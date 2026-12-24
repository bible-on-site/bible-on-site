package com.tanah.daily929.dev.shell

import com.tanah.daily929.dev.links.AppLink
import com.tanah.daily929.dev.navigation.ShellNavigationModel
import com.tanah.daily929.dev.navigation.ShellRoute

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
            val index = entries.indexOfFirst { it is ShellRoute.PerekReader }
            val reader = entries.filterIsInstance<ShellRoute.PerekReader>().firstOrNull()
            if (reader != null && index >= 0) {
                state.navigationModel.replaceAt(
                    index,
                    reader.copy(
                        perekId = target.perekId,
                        pasukNumber = target.pasukNumber,
                        articleId = target.articleId,
                    ),
                )
                navigator.renderCurrentRoute()
            }
            navigator.settleGate()
        }
    }
}
