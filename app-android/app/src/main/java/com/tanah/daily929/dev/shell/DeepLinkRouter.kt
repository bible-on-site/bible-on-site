package com.tanah.daily929.dev.shell

import com.tanah.daily929.dev.links.AppLink
import com.tanah.daily929.dev.navigation.ShellNavigationModel
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.navigation.retarget
import com.tanah.daily929.dev.reader.ui.PerekReaderSurface
import com.tanah.daily929.dev.reader.ui.ReaderLandingTarget

/**
 * Shell-side deep-link routing exactly as the home-navigation model specifies:
 * while any perek reader exists in the navigation stack the reader owns the
 * link — the shell delivers the target and performs no navigation; otherwise
 * the shell itself pushes `calendarReader` and the pushed reader consumes the
 * pending target during its initial load. All routing travels the queued
 * navigation path because links are dependent navigation, never user taps.
 */
internal class DeepLinkRouter(
    private val state: ShellState,
    private val navigator: ShellNavigator,
) {
    /**
     * Routes a link target — cold-start links (already stored in the pending
     * channel) and running links share the routing decision: a live reader
     * owns the retarget, otherwise the shell pushes `calendarReader` through
     * the queued navigation path.
     */
    fun route(target: AppLink.Target) {
        if (target.articleId != null) {
            navigator.openContentTarget(target)
            return
        }
        if (state.navigationModel.currentRoute() is ShellRoute.ArticleDetail) {
            navigator.openContentTarget(target)
            return
        }
        when (state.navigationModel.appLinkRouting()) {
            ShellNavigationModel.AppLinkRouting.PUSH_CALENDAR_READER -> pushReaderFor(target)
            ShellNavigationModel.AppLinkRouting.RETARGET_EXISTING_READER -> retargetLiveReader(target)
        }
    }

    private fun pushReaderFor(target: AppLink.Target) {
        navigator.pushQueued(
            ShellRoute.PerekReader(
                kind = ShellRoute.PerekReader.Kind.CALENDAR,
                perekId = target.perekId,
                pasukNumber = target.pasukNumber,
                articleId = target.articleId,
            ),
        )
    }

    private fun retargetLiveReader(target: AppLink.Target) {
        // The live reader owns the link: its stack entry retargets in place —
        // visible or not, the user returns to a reader pointing at the new
        // target. Delivery travels the queued path like every link retarget.
        state.gate.runQueuedNavigation {
            val entries = state.navigationModel.stackSnapshot()
            val index = state.navigationModel.topmostReaderIndex()
            val reader = entries.getOrNull(index) as? ShellRoute.PerekReader
            if (reader != null && index >= 0) {
                state.navigationModel.replaceAt(
                    index,
                    reader.retarget(
                        perekId = target.perekId,
                        pasukNumber = target.pasukNumber,
                        articleId = target.articleId,
                    ),
                )
                // The live reader owns this retarget without a navigation transition.
                // Rendering the route copy would increment the AnimatedContent key,
                // recreate the reader surface, and destroy session commentary state;
                // direct delivery is also the only path that can move the visible
                // creation-edge AndroidView. The model copy still preserves the anchor
                // for process-death or back-stack reconstruction.
                state.readerArticlesOpen = false
                state.readerSurface?.openScriptureLink(target)
            }
            navigator.settleGate()
        }
    }
}

internal fun PerekReaderSurface.openScriptureLink(target: AppLink.Target) {
    deliverScriptureLink(target, leaveArticles = { if (articleMode.open) articleMode.show(false) }) { perek, pasuk ->
        openLandingAt(perek, pasuk?.let { ReaderLandingTarget.Pasuk(it) })
    }
}

internal fun deliverScriptureLink(
    target: AppLink.Target,
    leaveArticles: () -> Unit,
    openScripture: (Int, Int?) -> Unit,
) {
    leaveArticles()
    openScripture(target.perekId, target.pasukNumber)
}
