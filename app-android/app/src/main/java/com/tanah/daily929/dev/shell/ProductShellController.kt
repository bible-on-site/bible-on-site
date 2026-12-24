package com.tanah.daily929.dev.shell

import android.content.Intent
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

    /** Builds the shell view hierarchy, restores state, and starts cold-start orchestration. */
    fun onCreate(savedInstanceState: Bundle?): View {
        val capsule = CapsuleTopBar(
            activity,
            onBack = { backPipeline.handleBackPress() },
            onHome = { navigator.navigateHome() },
        )
        navigator = ShellNavigator(activity, state, rootFrame, capsule, handler)
        navigator.featuredBinder = FeaturedCardBinder(activity, state, handler, background) { perekId ->
            navigator.pushUser(
                ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.CALENDAR, perekId = perekId),
            )
        }
        backPipeline = ShellBackPipeline(activity, state, navigator)
        linkRouter = DeepLinkRouter(state, navigator)
        restoreNavigationStack(savedInstanceState)
        showLoading(capsule)
        consumeColdStartLink()
        startStartupPipeline()
        return rootFrame
    }

    /** The activity's platform Back callback funnels into the shell pipeline. */
    fun handleBackPress() = backPipeline.handleBackPress()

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

    /** Serializes the navigation stack for process death. */
    fun onSaveInstanceState(outState: Bundle) {
        outState.putString(STATE_NAV_STACK, ShellStateSnapshot.serialize(state.navigationModel.stackSnapshot()))
    }

    /** Releases the background lanes. */
    fun onDestroy() {
        background.shutdown()
    }

    private fun showLoading(capsule: CapsuleTopBar) {
        rootFrame.removeAllViews()
        rootFrame.addView(LoadingScreenView.create(activity))
        capsule.update(navigationHistoryPresent = false, transientSurfacePresent = false, visible = false)
    }

    private fun consumeColdStartLink() {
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

    private fun restoreNavigationStack(savedInstanceState: Bundle?) {
        val payload = savedInstanceState?.getString(STATE_NAV_STACK) ?: return
        val routes = ShellStateSnapshot.deserialize(payload) ?: return
        for (route in routes) {
            state.navigationModel.push(route)
        }
    }

    private companion object {
        private const val STATE_NAV_STACK = "shell.navStack"
        private const val BACKGROUND_THREADS = 2
    }
}
