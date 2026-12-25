package com.tanah.daily929.dev.shell

import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.View
import android.widget.FrameLayout
import android.app.Activity
import com.tanah.daily929.dev.links.AppLink
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.preferences.AndroidPreferenceKeyValueStore
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.reader.perushim.AndroidPerushimEnvironment
import com.tanah.daily929.dev.restoration.ShellStateSnapshot
import com.tanah.daily929.dev.startup.StarterSnapshotCache
import com.tanah.daily929.dev.startup.StartupPipeline
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * The product shell's composition root — wires the startup pipeline, the
 * navigator, the deep-link router, and the Back pipeline around the shared
 * [ShellState]. All behavioral decisions live in the pure collaborators; this
 * class only binds platform edges (views, threads, intents, lifecycle).
 */
internal class ProductShellController(
    private val activity: Activity,
) {
    private val handler = Handler(Looper.getMainLooper())
    private val background: ExecutorService = Executors.newFixedThreadPool(BACKGROUND_THREADS)
    private val state = ShellState()
    private val rootFrame = FrameLayout(activity)
    private lateinit var navigator: ShellNavigator
    private lateinit var backPipeline: ShellBackPipeline
    private lateinit var linkRouter: DeepLinkRouter
    private var coldStartLinkPending = false
    private var destroyed = false

    /** Builds the shell view hierarchy, restores state, and starts cold-start orchestration. */
    fun onCreate(savedInstanceState: Bundle?): View {
        state.perushimEnvironment = AndroidPerushimEnvironment(activity)
        val capsule = CapsuleTopBar(
            activity,
            onBack = { backPipeline.handleBackPress() },
            onHome = { navigator.navigateHome() },
        )
        navigator = ShellNavigator(activity, state, rootFrame, capsule, handler, background)
        navigator.featuredBinder = FeaturedCardBinder(activity, state, handler, background) { perekId ->
            navigator.pushUser(
                ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.CALENDAR, perekId = perekId),
            )
        }
        backPipeline = ShellBackPipeline(activity, state, navigator)
        linkRouter = DeepLinkRouter(state, navigator)
        restoreInstanceState(savedInstanceState)
        rootFrame.setOnApplyWindowInsetsListener { view, insets ->
            // Android 15+ enforces edge-to-edge for this target. The custom shell
            // has no framework app bar to absorb the system insets, so the root
            // content must yield them explicitly; otherwise the status bar owns
            // the entire floating reader toolbar and the ⋮ menu cannot be tapped.
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) {
                val bars = insets.getInsets(android.view.WindowInsets.Type.systemBars())
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            }
            insets
        }
        rootFrame.setBackgroundColor(android.graphics.Color.WHITE)
        rootFrame.removeAllViews()
        rootFrame.addView(LoadingScreenView.create(activity))
        capsule.update(navigationHistoryPresent = false, transientSurfacePresent = false, visible = false)
        consumeColdStartLink(savedInstanceState)
        startStartupPipeline()
        return rootFrame
    }

    /** The activity's platform Back callback funnels into the shell pipeline. */
    fun handleBackPress() = backPipeline.handleBackPress()

    /** Home re-resolves its dated card whenever the activity returns to the foreground. */
    fun onResume() {
        if (state.startupComplete && state.navigationModel.currentRoute() is ShellRoute.Home) {
            navigator.featuredBinder?.bind()
        }
    }

    /** Deep links arriving while the shell runs route through the running-channel path. */
    fun onNewIntent(intent: Intent) {
        val target = AppLink.parse(intent.dataString) ?: return
        if (state.startupComplete) {
            linkRouter.route(target)
        } else {
            state.linkChannel.store(target)
            coldStartLinkPending = true
        }
    }

    /** Serializes the navigation stack and any still-undelivered link for process death. */
    fun onSaveInstanceState(outState: Bundle) {
        outState.putString(STATE_NAV_STACK, ShellStateSnapshot.serialize(state.navigationModel.stackSnapshot()))
        state.linkChannel.pendingTarget()?.let { target ->
            outState.putString(STATE_PENDING_LINK, ShellStateSnapshot.serializePendingTarget(target))
        }
        state.readerSurface?.let { surface ->
            val (sheetOpen, sheetQuery, sheetScrollY) = surface.perushimChrome.sheetInteractionState()
            outState.putBoolean(STATE_PERUSHIM_SHEET_OPEN, sheetOpen)
            outState.putString(STATE_PERUSHIM_SHEET_QUERY, sheetQuery)
            outState.putInt(STATE_PERUSHIM_SHEET_SCROLL, sheetScrollY)
            outState.putInt(STATE_FOCUSED_PASUK, surface.perushimChrome.focusedPasuk.overlay.focusedPasukNum)
            outState.putString(
                STATE_CHECKED_PERUSHIM,
                surface.perushimFeature.snapshot().checkedPerushim.joinToString(","),
            )
        }
    }

    /** Releases the background lanes and the featured card's dated refresh. */
    fun onDestroy() {
        destroyed = true
        navigator.featuredBinder?.close()
        state.perushimEnvironment?.close()
        state.perushimEnvironment = null
        background.shutdown()
    }

    private fun consumeColdStartLink(savedInstanceState: Bundle?) {
        if (savedInstanceState != null) {
            return
        }
        val target = AppLink.parse(activity.intent?.dataString) ?: return
        state.linkChannel.store(target)
        coldStartLinkPending = true
    }

    private fun startStartupPipeline() {
        val store = AndroidPreferenceKeyValueStore(activity)
        val lane = StartupPipeline.Lane { work -> background.execute(work) }
        val pipeline = StartupPipeline(catalogLane = lane, snapshotLane = lane)
        pipeline.start(
            catalogReads = listOf(ShellStartupBinder.catalogRead(activity)),
            snapshotReads = ShellStartupBinder.snapshotReads(activity, store),
            completionEdge = StartupPipeline.Lane { work -> handler.post(work) },
        ) { catalogOutcomes, snapshotOutcomes ->
            onStartupComplete(catalogOutcomes.firstOrNull(), snapshotOutcomes)
        }
    }

    private fun onStartupComplete(
        catalogOutcome: StartupPipeline.ReadOutcome<CatalogLanePayload>?,
        snapshotOutcomes: List<StartupPipeline.ReadOutcome<Any?>>,
    ) {
        if (destroyed) {
            return
        }
        val payload = (catalogOutcome as? StartupPipeline.ReadOutcome.Ready)?.value
        state.catalog = payload?.catalog
        state.schedule = payload?.schedule
        state.preferences = (snapshotOutcomes.getOrNull(0) as? StartupPipeline.ReadOutcome.Ready)
            ?.value as? AppPreferences
            ?: AppPreferences(AndroidPreferenceKeyValueStore(activity))
        state.starterSnapshot = (snapshotOutcomes.getOrNull(1) as? StartupPipeline.ReadOutcome.Ready)
            ?.value as? StarterSnapshotCache.StarterSnapshot
        // The masora tile reflows live on preference changes — the grid re-renders in place.
        state.preferences?.addChangeListener {
            handler.post {
                state.preferences?.let { prefs -> state.homeScreen?.renderTiles(prefs.masoraMenuEnabled) }
            }
        }
        // Startup always completes — even fully degraded — and swaps away from loading.
        state.startupComplete = true
        navigator.renderCurrentRoute()
        if (coldStartLinkPending) {
            coldStartLinkPending = false
            state.linkChannel.pendingTarget()?.let { linkRouter.route(it) }
        }
    }

    private fun restoreInstanceState(savedInstanceState: Bundle?) {
        val payload = savedInstanceState?.getString(STATE_NAV_STACK)
        val routes = ShellStateSnapshot.deserialize(payload)
        if (routes != null) {
            for (route in routes) {
                state.navigationModel.push(route)
            }
        }
        val target = ShellStateSnapshot.deserializePendingTarget(savedInstanceState?.getString(STATE_PENDING_LINK))
        if (target != null) {
            state.linkChannel.store(target)
            coldStartLinkPending = true
        }
        if (savedInstanceState?.containsKey(STATE_PERUSHIM_SHEET_OPEN) == true) {
            state.readerInteractionRestore = ReaderInteractionRestore(
                sheetOpen = savedInstanceState.getBoolean(STATE_PERUSHIM_SHEET_OPEN),
                sheetQuery = savedInstanceState.getString(STATE_PERUSHIM_SHEET_QUERY).orEmpty(),
                sheetScrollY = savedInstanceState.getInt(STATE_PERUSHIM_SHEET_SCROLL),
                focusedPasukNum = savedInstanceState.getInt(STATE_FOCUSED_PASUK).takeIf { it > 0 },
                checkedPerushim = savedInstanceState.getString(STATE_CHECKED_PERUSHIM).orEmpty()
                    .split(',')
                    .mapNotNull { it.toIntOrNull() },
            )
        }
    }

    private companion object {
        private const val STATE_NAV_STACK = "shell.navStack"
        private const val STATE_PENDING_LINK = "shell.pendingLink"
        private const val STATE_PERUSHIM_SHEET_OPEN = "reader.perushimSheetOpen"
        private const val STATE_PERUSHIM_SHEET_QUERY = "reader.perushimSheetQuery"
        private const val STATE_PERUSHIM_SHEET_SCROLL = "reader.perushimSheetScroll"
        private const val STATE_FOCUSED_PASUK = "reader.focusedPasuk"
        private const val STATE_CHECKED_PERUSHIM = "reader.checkedPerushim"
        private const val BACKGROUND_THREADS = 2
    }
}
