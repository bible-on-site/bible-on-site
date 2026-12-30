package com.tanah.daily929.dev.shell

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.shell.bookmarks.BookmarksManager
import com.tanah.daily929.dev.shell.bookmarks.BookmarksList
import com.tanah.daily929.dev.shell.bookmarks.BookmarksScreen

@Composable
internal fun BookmarksDestination(
    state: ShellState,
    navigator: ShellNavigator,
    capsuleVisible: Boolean,
    windowMetrics: ShellWindowMetrics,
) {
    val listState = remember(state) { state.bookmarksScroll } ?: return
    state.preferences?.let { preferences ->
        val manager = remember(preferences) { BookmarksManager(preferences) }
        val rows = remember(manager, state.preferenceVersion, state.catalog) {
            manager.rows { state.catalog?.perekSource(it) }
        }
        BookmarksScreen(manager, BookmarksList(rows, listState), capsuleVisible, windowMetrics) { perekId ->
            navigator.pushUser(ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.SEARCH, perekId))
        }
    }
}
