package com.tanah.daily929.dev.shell

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import com.tanah.daily929.dev.links.AppLink
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.preferences.AndroidPreferenceKeyValueStore
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.reader.perushim.AndroidPerushimEnvironment
import com.tanah.daily929.dev.search.AndroidSearchEnvironment
import com.tanah.daily929.dev.restoration.ShellStateSnapshot
import com.tanah.daily929.dev.shell.preferences.PerushimPackInteraction
import com.tanah.daily929.dev.startup.StarterSnapshotCache
import com.tanah.daily929.dev.startup.StartupPipeline
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * The product shell's composition root — wires the startup pipeline, the
 * navigator, the deep-link router, and the Back pipeline around the shared
 * [ShellState]. All behavioral decisions live in the pure collaborators; this
 * class only binds platform edges (threads, intents, lifecycle). Rendering is
 * declarative Compose state rather than imperative view hierarchy mutation.
 */
internal class ProductShellController(
    private val activity: Activity,
) {
    private val handler = Handler(Looper.getMainLooper())
    private val background: ExecutorService = Executors.newFixedThreadPool(BACKGROUND_THREADS)

    /** Shared observable shell state rendered by the Compose root. */
    val state = ShellState()

    /** The shell's single navigation coordinator. */
    lateinit var navigator: ShellNavigator
        private set

    /** The shell's single Back-consumption pipeline. */
    lateinit var backPipeline: ShellBackPipeline
        private set

    private lateinit var linkRouter: DeepLinkRouter
    private var coldStartLinkPending = false
    private var destroyed = false

    /** Restores state, wires collaborators, and starts cold-start orchestration. */
    fun onCreate(savedInstanceState: Bundle?) {
        val perushimEnvironment = AndroidPerushimEnvironment(activity)
        state.perushimEnvironment = perushimEnvironment
        state.perushimPackInteraction = PerushimPackInteraction(perushimEnvironment, handler, background)
        val searchEnvironment = AndroidSearchEnvironment(
            context = activity,
            perushimEnvironment = perushimEnvironment,
            preferenceStore = AndroidPreferenceKeyValueStore(activity),
        )
        searchEnvironment.loadPersistedSnapshot()
        state.searchEnvironment = searchEnvironment
        navigator = ShellNavigator(state, handler, background)
        navigator.featuredBinder = FeaturedCardBinder(activity, state, handler, background) { perekId ->
            navigator.pushUser(
                ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.CALENDAR, perekId = perekId),
            )
        }
        backPipeline = ShellBackPipeline(activity, state, navigator)
        linkRouter = DeepLinkRouter(state, navigator)
        restoreInstanceState(savedInstanceState)
        if (savedInstanceState == null) {
            AppLink.parse(activity.intent?.dataString)?.let { target ->
                state.linkChannel.store(target)
                coldStartLinkPending = true
            }
        }
        startStartupPipeline()
    }

    /** The activity's platform Back callback funnels into the shell pipeline. */
    fun handleBackPress() = backPipeline.handleBackPress()

    /** Records or clears live platform predictive-back progress for the rendered shell surface. */
    fun setPredictiveBackProgress(progress: Float, edgeDirection: Float) {
        state.predictiveBackProgress = progress
        state.predictiveBackEdgeDirection = edgeDirection
    }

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

    /** Serializes navigation, transient shell surfaces, and any still-undelivered link for recreation. */
    fun onSaveInstanceState(outState: Bundle) {
        outState.putString(
            STATE_NAV_STACK,
            ShellStateSnapshot.serialize(
                stack = state.navigationModel.stackSnapshot(),
                indexPickerVisible = state.indexPickerVisible,
                exitPromptVisible = state.exitPromptVisible,
            ),
        )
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
                surface.perushimFeature.currentSnapshot.checkedPerushim.joinToString(","),
            )
        }
    }

    /** Releases the background lanes and the featured card's dated refresh. */
    fun onDestroy() {
        destroyed = true
        navigator.featuredBinder?.close()
        state.readerSurface?.release()
        state.readerSurface = null
        state.perushimEnvironment?.close()
        state.perushimEnvironment = null
        state.searchEnvironment?.close()
        state.searchEnvironment = null
        background.shutdown()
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
        if (state.catalog == null) {
            // A restored picker must never become an invisible Back-consuming surface
            // when startup degrades to no catalog.
            state.indexPickerVisible = false
        }
        state.schedule = payload?.schedule
        state.preferences = (snapshotOutcomes.getOrNull(0) as? StartupPipeline.ReadOutcome.Ready)
            ?.value as? AppPreferences
            ?: AppPreferences(AndroidPreferenceKeyValueStore(activity))
        state.starterSnapshot = (snapshotOutcomes.getOrNull(1) as? StartupPipeline.ReadOutcome.Ready)
            ?.value as? StarterSnapshotCache.StarterSnapshot
        state.searchEnvironment?.let { environment ->
            environment.catalog = state.catalog
            if (environment.starterSnapshot == null) {
                environment.starterSnapshot = state.starterSnapshot
            }
            if (environment.graphQLService == null) {
                environment.graphQLService = runCatching {
                    com.tanah.daily929.dev.composition.AndroidReaderGraphQLFactory.create(activity)
                }.getOrNull()
            }
        }
        // Preference changes are live shell input: the masora grid reflows and
        // the featured card re-reads the mode-dependent resolution copy.
        state.preferences?.addChangeListener {
            handler.post {
                state.preferenceVersion++
                if (state.navigationModel.currentRoute() is ShellRoute.Home) {
                    navigator.featuredBinder?.bind()
                }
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
        val navigationSnapshot = ShellStateSnapshot.deserialize(payload)
        if (navigationSnapshot != null) {
            for (route in navigationSnapshot.routes) {
                state.navigationModel.push(route)
            }
            state.indexPickerVisible = navigationSnapshot.indexPickerVisible
            state.exitPromptVisible = navigationSnapshot.exitPromptVisible
            backPipeline.restoreExitPromptIfVisible()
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
