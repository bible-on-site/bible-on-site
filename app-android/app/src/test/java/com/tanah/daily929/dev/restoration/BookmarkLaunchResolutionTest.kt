package com.tanah.daily929.dev.restoration

import com.tanah.daily929.dev.navigation.ShellNavigationModel
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.reader.model.PasukViewportAnchor
import org.junit.Assert.assertEquals
import org.junit.Test

/** Bookmark reader restoration is independent of search navigation. */
class BookmarkLaunchResolutionTest {
    /** A recreated bookmark reader opens at the saved pasuk. */
    @Test
    fun `a bookmark reader restores its live pasuk after recreation`() {
        val navigation = ShellNavigationModel()
        val bookmarks = ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.BOOKMARKS)
        navigation.push(bookmarks)
        navigation.push(ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.SEARCH, perekId = 42))
        navigation.updateCurrentReaderTarget(perekId = 42, pasukAnchor = PasukViewportAnchor(7), articleId = null)

        val snapshot = requireNotNull(
            ShellStateSnapshot.deserialize(ShellStateSnapshot.serialize(navigation.stackSnapshot())),
        )
        val restoredReader = snapshot.routes.last() as ShellRoute.PerekReader
        val resolution = ReaderLaunchResolution.resolveRoute(
            restoredReader,
            ReaderLaunchResolution.Input(perekToLoadMode = 0, lastLearntPerek = null, todaysPerekId = 30),
        )

        assertEquals(42, resolution.perekId)
        assertEquals(7, resolution.pasukNumber)
        assertEquals(ReaderLaunchResolution.Source.SEARCH_LANDING, resolution.source)
    }
}
