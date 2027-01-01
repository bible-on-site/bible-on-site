package com.tanah.daily929.dev.shell

import com.tanah.daily929.dev.parasha.ScrollColumn
import com.tanah.daily929.dev.parasha.ScrollCoordinate
import com.tanah.daily929.dev.parasha.ScrollRow
import com.tanah.daily929.dev.parasha.ScrollWord
import com.tanah.daily929.dev.preferences.InMemoryPreferenceStore
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.data.PasukSegment
import com.tanah.daily929.dev.shell.parasha.TiqqunRowGeometry
import com.tanah.daily929.dev.shell.parasha.TiqqunRowPlace
import com.tanah.daily929.dev.shell.parasha.TiqqunState
import com.tanah.daily929.dev.shell.parasha.TiqqunView
import com.tanah.daily929.dev.shell.parasha.tiqqunUnitStartRow
import kotlin.math.roundToInt
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Pure row and column continuity rules of the scroll reader. */
class TiqqunRowContinuityTest {
    /** The opening row is the first row that contains a word of the reading, not the top of the column. */
    @Test
    fun openingRowIsFirstRowThatHasAUnitWord() {
        val column = ScrollColumn(
            6,
            listOf(
                ScrollRow(listOf(listOf(scrollWord(inUnit = false))), isOpen = false),
                ScrollRow(listOf(listOf(scrollWord(inUnit = true))), isOpen = false),
            ),
        )

        assertEquals(1, tiqqunUnitStartRow(column))
        assertEquals(0, tiqqunUnitStartRow(null))
    }

    /** A row held through a view change keeps its identity and its viewport offset in the new row height. */
    @Test
    fun heldRowSurvivesADifferentRowHeight() {
        val oldScroll = (HANDLE + OLD_TOP + 20 * OLD_ROW_HEIGHT - 7f).roundToInt()

        val place = TiqqunRowGeometry(HANDLE, OLD_TOP, OLD_ROW_HEIGHT).capture(2, oldScroll)
        val restored = TiqqunRowGeometry(HANDLE, NEW_TOP, NEW_ROW_HEIGHT).scrollValue(place)

        assertEquals(2, place.columnIndex)
        assertEquals(20, place.rowIndex)
        assertEquals(7f, place.rowViewportOffset, TOLERANCE)
        assertEquals((HANDLE + NEW_TOP + 20 * NEW_ROW_HEIGHT - 7f).roundToInt(), restored)
    }

    /** Integer scrolling may round an exact row boundary by a fraction; capture must not skip that row. */
    @Test
    fun roundedRowBoundaryKeepsItsRow() {
        val rowHeight = 15.3f
        val place = TiqqunRowPlace(columnIndex = 1, rowIndex = 20, rowViewportOffset = 0f)
        val rows = TiqqunRowGeometry(HANDLE, OLD_TOP, rowHeight)
        val scroll = rows.scrollValue(place)

        val captured = rows.capture(1, scroll)

        assertEquals(20, captured.rowIndex)
    }

    /** A row cut by the viewport top yields the anchor to the first whole row, as the website does. */
    @Test
    fun partiallyVisibleRowYieldsTheFirstWholeRow() {
        val scroll = (HANDLE + OLD_TOP + 8 * OLD_ROW_HEIGHT + 5f).roundToInt()

        val place = TiqqunRowGeometry(HANDLE, OLD_TOP, OLD_ROW_HEIGHT).capture(0, scroll)

        assertEquals(9, place.rowIndex)
        assertEquals(OLD_ROW_HEIGHT - 5f, place.rowViewportOffset, TOLERANCE)
    }

    /** Peeking is row-scoped, toggles off on the same row, and closes when the whole view changes. */
    @Test
    fun peekShowsOneVocalizedRowAndClosesWithTheView() {
        val state = TiqqunState(InMemoryPreferenceStore())

        state.togglePeek(6, 31)
        assertEquals(31, state.peekedRow?.rowIndex)
        assertEquals(6, state.peekedRow?.columnNumber)
        state.togglePeek(6, 32)
        assertEquals(32, state.peekedRow?.rowIndex)
        state.togglePeek(6, 32)
        assertNull(state.peekedRow)

        state.togglePeek(6, 31)
        state.choose(TiqqunView.POINTED)
        assertNull(state.peekedRow)
    }

    private fun scrollWord(inUnit: Boolean): ScrollWord {
        val segment = PasukSegment(PasukSegment.Type.QRI, "א", pairedOffset = null)
        val pasuk = Pasuk(perekId = 1, pasukNum = 1, text = "א", segments = listOf(segment))
        return ScrollWord(ScrollCoordinate(1, 1, 0), "א", special = null, inUnit = inUnit, pasuk = pasuk)
    }

    private companion object {
        const val HANDLE = 30f
        const val OLD_TOP = 16f
        const val NEW_TOP = 32f
        const val OLD_ROW_HEIGHT = 15.5f
        const val NEW_ROW_HEIGHT = 31f
        const val TOLERANCE = 0.01f
    }
}
