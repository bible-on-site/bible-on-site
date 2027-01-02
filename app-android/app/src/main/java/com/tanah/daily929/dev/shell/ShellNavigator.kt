package com.tanah.daily929.dev.shell

import android.app.Activity
import android.os.Handler
import com.tanah.daily929.dev.links.AppLink
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.navigation.openLinkedTarget
import com.tanah.daily929.dev.reader.model.PasukViewportAnchor
import com.tanah.daily929.dev.reader.ui.PerekReaderSurface
import com.tanah.daily929.dev.search.ui.SearchResultNavigator
import java.util.concurrent.ExecutorService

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
    private val background: ExecutorService,
) {
    /** Binder for the featured card — wired by the controller after construction. */
    var featuredBinder: FeaturedCardBinder? = null

    /** Reader-surface construction, grouped away from navigation decisions. */
    internal val readerSurfaces = ReaderSurfaces()

    /**
     * User-initiated push — absorbed while a transition is in flight. A repeat of the current
     * route is dropped: a second tap can land after the gate settles but before the page changes.
     */
    fun pushUser(
        route: ShellRoute,
        searchReaderPerushLanding: com.tanah.daily929.dev.reader.ui.ReaderLandingTarget.Perush? = null,
    ) {
        if (searchReaderPerushLanding == null && state.navigationModel.currentRoute() == route) return
        state.gate.runUserNavigation {
            state.pendingSearchReaderPerushLanding = searchReaderPerushLanding
            performPush(route)
        }
    }

    /** Dependent/programmatic push — queued behind any in-flight transition. */
    fun pushQueued(route: ShellRoute) {
        state.gate.runQueuedNavigation { performPush(route) }
    }

    fun openContentTarget(target: AppLink.Target) {
        state.gate.runQueuedNavigation {
            if (state.linkChannel.pendingTarget() == target) state.linkChannel.consume()
            state.readerArticlesOpen = false
            state.navigationModel.openLinkedTarget(target)
            renderCurrentRoute()
            settleGate()
        }
    }

    /** Rail destination navigation — alternating top-level destinations replace rather than accumulate. */
    fun pushRailDestination(route: ShellRoute) {
        if (state.navigationModel.currentRoute() == route) {
            return
        }
        state.gate.runUserNavigation {
            if (state.navigationModel.navigateRailDestination(route)) {
                renderCurrentRoute()
            }
            settleGate()
        }
    }

    /** The capsule home action — absolute root navigation, no-op never arms the gate. */
    fun navigateHome() {
        state.gate.runUserNavigation {
            if (state.navigationModel.navigateHome()) {
                state.readerArticlesOpen = false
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

    /** Whether startup supplied the dependencies the real reader surface requires. */
    val readerSurfaceAvailable: Boolean
        get() = state.catalog != null && state.preferences != null && state.perushimEnvironment != null

    /** Reader-surface construction and shell action wiring. */
    internal inner class ReaderSurfaces {
        /** Builds the master reader surface for Compose's AndroidView host and wires its shell actions. */
        fun create(activity: Activity, route: ShellRoute.PerekReader): PerekReaderSurface? {
            val installer = ReaderSurfaceInstaller(activity, state, handler, background)
            installer.onOpenPicker = { openIndexPicker() }
            installer.onOpenPerushimDownloadPreferences = {
                state.perushimDownloadRequested = true
                pushUser(ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.PREFERENCES))
            }
            installer.onOpenPerekLink = { target ->
                val liveReader = state.readerSurface
                if (target.articleId != null) {
                    openContentTarget(target)
                } else if (liveReader != null) {
                    state.navigationModel.updateCurrentReaderTarget(
                        perekId = target.perekId,
                        pasukAnchor = target.pasukNumber?.let(::PasukViewportAnchor),
                        articleId = target.articleId,
                    )
                    liveReader.openScriptureLink(target)
                } else {
                    pushUser(
                        ShellRoute.PerekReader(
                            ShellRoute.PerekReader.Kind.CALENDAR,
                            perekId = target.perekId,
                            pasukNumber = target.pasukNumber,
                            articleId = target.articleId,
                        ),
                    )
                }
            }
            installer.onOpenSearchResult = { result ->
                when (val resolution = SearchResultNavigator.resolve(result)) {
                    is SearchResultNavigator.Resolution.Push -> pushUser(
                        route = resolution.route,
                        searchReaderPerushLanding = resolution.perushLanding,
                    )
                    SearchResultNavigator.Resolution.OpenPerekPicker -> openIndexPicker()
                }
            }
            state.readerSurface?.let { previous ->
                state.readerInteractionRestore = previous.interactionSnapshot()
                previous.release()
            }
            val surface = installer.createSurface(route)
            surface?.onOpenPreferences = {
                pushUser(ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.PREFERENCES))
            }
            surface?.perushimChrome?.onOpenPediaLink = { pushUser(ShellRoute.TanahpediaEntry(it)) }
            state.readerSurface = surface
            if (surface != null) state.articleFeature?.installReaderArticles(surface)
            return surface
        }
    }

    /**
     * Captures the current route's render snapshot. Reader-launch side effects
     * stay in the surface installer, so recomposition evidence remains pure.
     */
    fun renderCurrentRoute() {
        if (!state.startupComplete) {
            return
        }
        val stack = state.navigationModel.stackSnapshot()
        state.retainListScrollFor(stack)
        val route = stack.last()
        if (route !is ShellRoute.PerekReader) {
            state.readerSurface?.release()
            state.readerSurface = null
            state.readerInteractionRestore = null
            state.pendingSearchReaderPerushLanding = null
        } else if (!readerSurfaceAvailable) {
            // A one-shot landing belongs transactionally to its accepted push:
            // when this render cannot construct a reader, it must not leak into
            // an unrelated reader opened later.
            state.pendingSearchReaderPerushLanding = null
        }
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

    /** The shared push body — every push renders synchronously then settles the gate. */
    private val performPush: (ShellRoute) -> Unit = { route ->
        if (route is ShellRoute.PerekReader) state.readerArticlesOpen = false
        state.navigationModel.push(route)
        renderCurrentRoute()
        settleGate()
    }
}

/** The scaffold surface's resolution evidence — a pure projection of the route and catalog. */
private fun resolutionSummary(
    route: ShellRoute,
    state: ShellState,
): List<Pair<String, String>> {
    if (route !is ShellRoute.PerekReader) {
        return listOf("route" to route.routeName)
    }
    val summary = mutableListOf("route" to route.routeName)
    route.perekId?.let { summary.add("perekId" to it.toString()) }
    route.pasukNumber?.let { summary.add("pasuk" to it.toString()) }
    route.articleId?.let { summary.add("articleId" to it.toString()) }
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
