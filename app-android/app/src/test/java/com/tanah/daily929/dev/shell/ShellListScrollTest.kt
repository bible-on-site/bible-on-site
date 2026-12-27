package com.tanah.daily929.dev.shell

import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.preferences.InMemoryPreferenceStore
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertSame
import org.junit.Test

/** Scroll anchors follow the lifetime of their destination visits. */
class ShellListScrollTest {
    private val state = ShellState(InMemoryPreferenceStore())
    private val navigation = state.navigationModel
    private val bookmarks = ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.BOOKMARKS)
    private val parasha = ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.PARASHA_LIST)
    private val perek = ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.SEARCH, perekId = 10)

    /** A reader above Bookmarks preserves the row and pixel offset when popped. */
    @Test
    fun retainsBookmarksAnchorUntilTheListLeavesTheStack() {
        navigation.push(bookmarks)
        val scroll = state.bookmarksScroll
        scroll.requestScrollToItem(8, 23)
        navigation.push(perek)
        state.retainListScrollFor(navigation.stackSnapshot())
        navigation.pop()
        state.retainListScrollFor(navigation.stackSnapshot())

        assertSame(scroll, state.bookmarksScroll)
        assertEquals(8, state.bookmarksScroll.firstVisibleItemIndex)
        assertEquals(23, state.bookmarksScroll.firstVisibleItemScrollOffset)

        navigation.pop()
        state.retainListScrollFor(navigation.stackSnapshot())
        assertEquals(0, state.bookmarksScroll.firstVisibleItemIndex)
        assertEquals(0, state.bookmarksScroll.firstVisibleItemScrollOffset)
    }

    /** Popping the unit restores the catalog and preserves the reader anchor for that unit. */
    @Test
    fun retainsParashaCatalogAndSameUnitAnchorsWithinOneVisit() {
        navigation.push(parasha)
        state.parashaScroll.catalog.requestScrollToItem(15, 30)
        navigation.push(ShellRoute.ParashaReader(10))
        val scroll = state.parashaScroll.readerFor(10)
        scroll.requestScrollToItem(7, 21)
        navigation.push(perek)
        state.retainListScrollFor(navigation.stackSnapshot())
        navigation.pop()
        state.retainListScrollFor(navigation.stackSnapshot())
        navigation.pop()
        state.retainListScrollFor(navigation.stackSnapshot())

        assertEquals(15, state.parashaScroll.catalog.firstVisibleItemIndex)
        assertEquals(30, state.parashaScroll.catalog.firstVisibleItemScrollOffset)
        assertSame(scroll, state.parashaScroll.readerFor(10))
        assertEquals(7, scroll.firstVisibleItemIndex)
        assertEquals(21, scroll.firstVisibleItemScrollOffset)

        navigation.pop()
        state.retainListScrollFor(navigation.stackSnapshot())
        assertEquals(0, state.parashaScroll.catalog.firstVisibleItemIndex)
    }

    /** A different unit starts from the top without disturbing the catalog. */
    @Test
    fun resetsReaderAnchorOnlyWhenTheUnitChanges() {
        val firstUnit = state.parashaScroll.readerFor(10)
        firstUnit.requestScrollToItem(7, 21)
        val nextUnit = state.parashaScroll.readerFor(11)

        assertNotSame(firstUnit, nextUnit)
        assertEquals(0, nextUnit.firstVisibleItemIndex)
        assertEquals(0, nextUnit.firstVisibleItemScrollOffset)
        assertSame(nextUnit, state.parashaScroll.readerFor(11))
        assertEquals(0, state.parashaScroll.readerFor(10).firstVisibleItemIndex)
    }
}
