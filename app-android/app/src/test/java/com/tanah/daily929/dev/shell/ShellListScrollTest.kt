package com.tanah.daily929.dev.shell

import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.preferences.InMemoryPreferenceStore
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertNull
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
        state.retainListScrollFor(navigation.stackSnapshot())
        val scroll = checkNotNull(state.bookmarksScroll)
        scroll.requestScrollToItem(8, 23)
        navigation.push(perek)
        state.retainListScrollFor(navigation.stackSnapshot())
        navigation.pop()
        state.retainListScrollFor(navigation.stackSnapshot())

        assertSame(scroll, state.bookmarksScroll)
        assertEquals(8, scroll.firstVisibleItemIndex)
        assertEquals(23, scroll.firstVisibleItemScrollOffset)

        navigation.pop()
        state.retainListScrollFor(navigation.stackSnapshot())
        assertNull(state.bookmarksScroll)
        navigation.push(bookmarks)
        state.retainListScrollFor(navigation.stackSnapshot())
        val newVisit = checkNotNull(state.bookmarksScroll)
        assertEquals(0, newVisit.firstVisibleItemIndex)
        assertEquals(0, newVisit.firstVisibleItemScrollOffset)
    }

    /** A nested visit cannot overwrite the original list, and its depth can be reused after Back. */
    @Test
    fun retainsIndependentAnchorsForNestedBookmarksVisits() {
        navigation.push(bookmarks)
        state.retainListScrollFor(navigation.stackSnapshot())
        val original = checkNotNull(state.bookmarksScroll)
        original.requestScrollToItem(8, 23)
        navigation.push(perek)
        navigation.push(ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.PREFERENCES))
        navigation.push(bookmarks)
        state.retainListScrollFor(navigation.stackSnapshot())
        val nested = checkNotNull(state.bookmarksScroll)
        assertNotSame(original, nested)
        assertEquals(0, nested.firstVisibleItemIndex)
        nested.requestScrollToItem(3, 19)

        navigation.pop()
        state.retainListScrollFor(navigation.stackSnapshot())
        navigation.push(bookmarks)
        state.retainListScrollFor(navigation.stackSnapshot())
        val reopened = checkNotNull(state.bookmarksScroll)
        assertNotSame(nested, reopened)
        assertEquals(0, reopened.firstVisibleItemIndex)
        assertEquals(0, reopened.firstVisibleItemScrollOffset)

        repeat(3) {
            navigation.pop()
            state.retainListScrollFor(navigation.stackSnapshot())
        }
        assertSame(original, state.bookmarksScroll)
        assertEquals(8, original.firstVisibleItemIndex)
        assertEquals(23, original.firstVisibleItemScrollOffset)

        navigation.navigateHome()
        state.retainListScrollFor(navigation.stackSnapshot())
        assertNull(state.bookmarksScroll)
        navigation.push(bookmarks)
        state.retainListScrollFor(navigation.stackSnapshot())
        assertNotSame(original, state.bookmarksScroll)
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

    /** A special-day reader belongs to the same catalog visit and retains its list anchor. */
    @Test
    fun retainsParashaCatalogAcrossASpecialDayReader() {
        navigation.push(parasha)
        state.retainListScrollFor(navigation.stackSnapshot())
        val original = state.parashaScroll
        original.catalog.requestScrollToItem(20, 12)
        navigation.push(ShellRoute.TiqqunOccasionReader("שבת-שקלים"))
        state.retainListScrollFor(navigation.stackSnapshot())
        navigation.push(perek)
        state.retainListScrollFor(navigation.stackSnapshot())
        navigation.pop()
        state.retainListScrollFor(navigation.stackSnapshot())
        navigation.pop()
        state.retainListScrollFor(navigation.stackSnapshot())

        assertSame(original, state.parashaScroll)
        assertEquals(20, state.parashaScroll.catalog.firstVisibleItemIndex)
        assertEquals(12, state.parashaScroll.catalog.firstVisibleItemScrollOffset)
    }

    /** Opening a perek captures the reader offset before the outgoing layout is disposed. */
    @Test
    fun openingPerekRetainsAnIndependentParashaReaderAnchor() {
        val original = state.parashaScroll.readerFor(10)
        original.requestScrollToItem(7, 21)

        state.parashaScroll.openPerek(1) { assertEquals(1, it) }
        original.requestScrollToItem(0)

        val restored = state.parashaScroll.readerFor(10)
        assertEquals(7, restored.firstVisibleItemIndex)
        assertEquals(21, restored.firstVisibleItemScrollOffset)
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
