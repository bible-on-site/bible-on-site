package com.tanah.daily929.dev.shell

import android.os.Handler
import com.tanah.daily929.dev.navigation.ShellRoute

/**
 * The shell's navigation coordinator — drives the navigation model through
 * the gate and records render snapshots for Compose. Every navigation input
 * funnels through [pushUser], [pushQueued], [navigateHome], or [pop]; there
 * are no parallel navigation paths. Rendering itself is declarative: the
 * composable shell observes [ShellState].
 */
internal class ShellNavigator(
    private val state: ShellState,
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

    /** Opens the cascading index picker when the offline catalog is available. */
    fun openIndexPicker() {
        if (state.catalog != null) {
            state.indexPickerVisible = true
        }
    }

    /** Closes the cascading index picker without navigating. */
    fun closeIndexPicker() {
        state.indexPickerVisible = false
    }

    /** Confirms a perek selection from the cascading picker and pushes its reader. */
    fun chooseIndexPerek(perekId: Int) {
        state.indexPickerVisible = false
        pushUser(ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.CALENDAR, perekId = perekId))
    }

    /**
     * Captures the current route's render snapshot. Resolution evidence is
     * computed here, not during recomposition, so the pending-link channel is
     * consumed exactly once for each rendered reader surface.
     */
    fun renderCurrentRoute() {
        if (!state.startupComplete) {
            return
        }
        val route = state.navigationModel.currentRoute()
        state.scaffoldResolutionSummary = if (route is ShellRoute.Home) {
            emptyList()
        } else {
            resolutionSummary(route, state)
        }
        state.navigationVersion++
        if (route is ShellRoute.Home) {
            featuredBinder?.bind()
        }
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
