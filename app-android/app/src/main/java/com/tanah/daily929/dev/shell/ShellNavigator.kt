package com.tanah.daily929.dev.shell

import android.os.Handler
import android.view.View
import android.widget.FrameLayout
import android.app.Activity
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.shell.home.HomeScreenView

/**
 * The shell's navigation renderer — drives the navigation model through the
 * gate, swaps the content surface for the current route, and keeps the
 * capsule chrome derived from live state. Every navigation input funnels
 * through [pushUser], [pushQueued], [navigateHome], or [pop]; there are no
 * parallel navigation paths.
 */
internal class ShellNavigator(
    private val activity: Activity,
    private val state: ShellState,
    private val rootFrame: FrameLayout,
    private val capsule: CapsuleTopBar,
    private val handler: Handler,
) {
    /** Binder for the featured card — wired by the controller after construction. */
    var featuredBinder: FeaturedCardBinder? = null

    /** User-initiated push — absorbed while a transition is in flight. */
    fun pushUser(route: ShellRoute) {
        state.gate.runUserNavigation { performPush(route) }
    }

    /** Dependent/programmatic push — queued behind any in-flight transition. */
    fun pushQueued(route: ShellRoute) {
        state.gate.runQueuedNavigation { performPush(route) }
    }

    /** The capsule home action — absolute root navigation, no-op never arms the gate. */
    fun navigateHome() {
        state.gate.runUserNavigation {
            if (state.navigationModel.navigateHome()) {
                renderCurrentRoute()
            }
            settleGate()
        }
    }

    /** Pops one level through the Back pipeline. */
    fun pop() {
        if (state.navigationModel.pop()) {
            renderCurrentRoute()
        }
    }

    /** The synchronous render — swaps the surface and re-derives capsule state. */
    fun renderCurrentRoute() {
        if (!state.startupComplete) {
            return
        }
        when (val route = state.navigationModel.currentRoute()) {
            is ShellRoute.Home -> renderHome()
            else -> renderScaffold(route)
        }
        // Android hides the capsule by default — system Back already exists —
        // and the tri-state's explicit-show value is the only visible state.
        capsule.update(
            navigationHistoryPresent = state.navigationModel.canPop(),
            transientSurfacePresent = state.indexPicker?.isShowing == true,
            visible = state.preferences?.inAppBackButton == AppPreferences.IN_APP_BACK_SHOW,
        )
    }

    /** Releases the gate on the next frame — the synchronous renderer's settle point. */
    fun settleGate() {
        handler.post { state.gate.completeTransition() }
    }

    private fun performPush(route: ShellRoute) {
        state.navigationModel.push(route)
        renderCurrentRoute()
        settleGate()
    }

    private fun renderHome() {
        val binder = featuredBinder
        val screen = HomeScreenView(
            activity,
            object : HomeScreenView.Callbacks {
                override fun onPreferences() = pushUser(ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.PREFERENCES))
                override fun onSearch() = pushUser(ShellRoute.HomeSearch)
                override fun onFeaturedOpen() = binder?.openFeatured() ?: Unit
                override fun onFeaturedRetry() = binder?.retry() ?: Unit
                override fun onTile(destination: ShellRoute.ScaffoldDestination) =
                    pushUser(ShellRoute.Scaffold(destination))

                override fun onIndexPicker() = openIndexPicker()
            },
        )
        state.homeScreen = screen
        screen.renderTiles(state.preferences?.masoraMenuEnabled ?: false)
        rootFrame.removeAllViews()
        rootFrame.addView(screen.view)
        rootFrame.addView(capsule.view)
        binder?.bind()
    }

    private fun renderScaffold(route: ShellRoute) {
        rootFrame.removeAllViews()
        rootFrame.addView(ScaffoldScreenView.create(activity, route, resolutionSummary(route, state)))
        rootFrame.addView(capsule.view)
    }

    private fun openIndexPicker() {
        val catalog = state.catalog ?: return
        val picker = IndexPickerDialog(activity, catalog) { perekId ->
            state.indexPicker = null
            pushUser(ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.CALENDAR, perekId = perekId))
        }
        state.indexPicker = picker
        picker.show()
    }
}

/**
 * The scaffold surface's resolution evidence — a pure projection of the route
 * plus the one channel side effect the reader's initial load owns: a pending
 * deep-link target is consumed exactly once, during the first render, and the
 * scaffold surfaces the consumption as channel evidence.
 */
private fun resolutionSummary(route: ShellRoute, state: ShellState): List<Pair<String, String>> {
    if (route !is ShellRoute.PerekReader) {
        return listOf("route" to route.routeName)
    }
    val summary = mutableListOf("route" to route.routeName)
    route.perekId?.let { summary.add("perekId" to it.toString()) }
    route.pasukNumber?.let { summary.add("pasuk" to it.toString()) }
    route.articleId?.let { summary.add("articleId" to it.toString()) }
    state.linkChannel.consume()?.let { pending ->
        summary.add("consumedPendingPerek" to pending.perekId.toString())
    }
    val catalog = state.catalog
    if (catalog != null) {
        route.perekId?.let { perekId ->
            catalog.perekSource(perekId)?.let { source ->
                summary.add("source" to source)
            }
        }
    }
    return summary
}
