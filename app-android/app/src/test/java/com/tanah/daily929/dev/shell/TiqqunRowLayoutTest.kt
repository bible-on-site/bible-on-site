package com.tanah.daily929.dev.shell

import com.tanah.daily929.dev.parasha.ScrollColumn
import com.tanah.daily929.dev.preferences.InMemoryPreferenceStore
import com.tanah.daily929.dev.shell.parasha.TiqqunCasing
import com.tanah.daily929.dev.shell.parasha.TiqqunRowPlacement
import com.tanah.daily929.dev.shell.parasha.TiqqunState
import com.tanah.daily929.dev.shell.parasha.TiqqunView
import com.tanah.daily929.dev.shell.parasha.TiqqunWordSize
import com.tanah.daily929.dev.shell.parasha.naturalTiqqunRowWidth
import com.tanah.daily929.dev.shell.parasha.placeTiqqunRow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Row justification of the scroll and the reader's choices for it. */
class TiqqunRowLayoutTest {
    private val word = TiqqunWordSize(width = 20f, gapAfter = 5f)

    /** A full row reaches the left edge: letters stretch first, then word spaces widen. */
    @Test
    fun fullRowReachesBothEdges() {
        val row = place(listOf(List(3) { word }), isOpen = false)

        assertEquals(1.1f, row.stretch, TOLERANCE)
        assertEquals(COLUMN, row.offsets.last().last() + word.width * row.stretch, TOLERANCE)
    }

    /** An open section keeps the natural width and leaves the rest blank. */
    @Test
    fun openSectionStaysNatural() {
        val row = place(listOf(List(3) { word }), isOpen = true)

        assertEquals(1f, row.stretch, TOLERANCE)
        assertEquals(listOf(0f, 25f, 50f), row.offsets.single())
    }

    /** The groups of a closed section keep their words together and meet both edges. */
    @Test
    fun closedSectionSpaceTakesTheRest() {
        val row = place(listOf(listOf(word), listOf(word)), isOpen = false)

        assertEquals(listOf(listOf(0f), listOf(COLUMN - word.width)), row.offsets)
    }

    /** A sectioned row's natural width keeps at least the minimum section spaces. */
    @Test
    fun naturalWidthKeepsSectionSpaces() {
        val width = naturalTiqqunRowWidth(listOf(listOf(word), listOf(word)), COLUMN)

        assertEquals(word.width * 2 + COLUMN * 0.08f, width, TOLERANCE)
    }

    /** A row longer than the column shrinks into it, with a visible section space. */
    @Test
    fun longRowsShrinkIntoTheColumn() {
        val row = place(listOf(List(4) { word }, List(4) { word }), isOpen = false)

        assertTrue(row.stretch < 1f)
        assertEquals(COLUMN, row.offsets.last().last() + word.width * row.stretch, TOLERANCE)
        assertTrue(row.offsets[1].first() > row.offsets[0].last() + word.width * row.stretch)
    }

    /** A blank row places nothing. */
    @Test
    fun blankRowPlacesNothing() = assertTrue(place(emptyList(), isOpen = false).offsets.isEmpty())

    /** A load that returned nothing does not count, so the next visit tries again. */
    @Test
    fun retriesAnEmptyLoad() {
        val state = TiqqunState(InMemoryPreferenceStore())
        state.show(1, emptyList())
        assertFalse(state.isLoaded(1))

        state.show(1, listOf(ScrollColumn(1, emptyList())))
        assertTrue(state.isLoaded(1))
        assertFalse(state.isLoaded(2))
    }

    /** The outside is remembered, and a tap moves between the two texts. */
    @Test
    fun remembersTheOutsideAndTogglesTheText() {
        val store = InMemoryPreferenceStore()
        val state = TiqqunState(store)
        assertEquals(TiqqunCasing.ROLLERS, state.casing)

        state.choose(TiqqunCasing.TIK)
        state.toggleText()

        assertEquals(TiqqunCasing.TIK, TiqqunState(store).casing)
        assertEquals(TiqqunView.POINTED, state.view)
        state.toggleText()
        assertEquals(TiqqunView.SCROLL, state.view)
    }

    private fun place(blocks: List<List<TiqqunWordSize>>, isOpen: Boolean): TiqqunRowPlacement =
        placeTiqqunRow(blocks, COLUMN, isOpen, maxStretch = 1.1f)

    private companion object {
        const val COLUMN = 100f
        const val TOLERANCE = 0.01f
    }
}
