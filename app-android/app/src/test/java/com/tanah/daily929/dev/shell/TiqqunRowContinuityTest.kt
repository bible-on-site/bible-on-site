package com.tanah.daily929.dev.shell

import androidx.compose.foundation.ScrollState
import com.tanah.daily929.dev.parasha.ScrollColumn
import com.tanah.daily929.dev.parasha.ScrollCoordinate
import com.tanah.daily929.dev.parasha.ScrollRow
import com.tanah.daily929.dev.parasha.ScrollWord
import com.tanah.daily929.dev.preferences.InMemoryPreferenceStore
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.data.PasukSegment
import com.tanah.daily929.dev.shell.parasha.TiqqunContinuityController
import com.tanah.daily929.dev.shell.parasha.TiqqunMetrics
import com.tanah.daily929.dev.shell.parasha.TiqqunRowGeometry
import com.tanah.daily929.dev.shell.parasha.TiqqunRowPlace
import com.tanah.daily929.dev.shell.parasha.TiqqunRowTarget
import com.tanah.daily929.dev.shell.parasha.TiqqunState
import com.tanah.daily929.dev.shell.parasha.TiqqunSurfaceLayout
import com.tanah.daily929.dev.shell.parasha.TiqqunSurfaceRegistry
import com.tanah.daily929.dev.shell.parasha.TiqqunTorahScrollData
import com.tanah.daily929.dev.shell.parasha.TiqqunView
import com.tanah.daily929.dev.shell.parasha.captureTiqqunHeldPlace
import com.tanah.daily929.dev.shell.parasha.restoreTiqqunScrollValue
import com.tanah.daily929.dev.shell.parasha.tiqqunRowTargetOf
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
                ScrollRow(listOf(listOf(scrollWord(inUnit = false, segmentIndex = 1))), isOpen = false),
                ScrollRow(listOf(listOf(scrollWord(inUnit = true))), isOpen = false),
            ),
        )

        assertEquals(1, tiqqunUnitStartRow(column))
        assertEquals(0, tiqqunUnitStartRow(null))
        assertEquals(TiqqunRowTarget(columnIndex = 0, rowIndex = 1), tiqqunRowTargetOf(listOf(column), 1, 1))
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

    /** A short Haftarah column clamps row capture to its own height rather than the Torah's 42 rows. */
    @Test
    fun shortScrollCapturesWithinItsOwnRows() {
        val rows = TiqqunRowGeometry(HANDLE, OLD_TOP, OLD_ROW_HEIGHT, rowCount = 6)

        val place = rows.capture(0, (HANDLE + OLD_TOP + 30 * OLD_ROW_HEIGHT).roundToInt())

        assertEquals(5, place.rowIndex)
    }

    /** A row in the Haftarah scroll beneath the Torah is captured and restored in shared vertical coordinates. */
    @Test
    fun heldRowCrossesBetweenStackedScrolls() {
        val haftarahTop = 1000f
        val localScroll = (HANDLE + OLD_TOP + 6 * OLD_ROW_HEIGHT - 7f).roundToInt()
        val sharedScroll = (haftarahTop + localScroll).roundToInt()
        val surfaces = listOf(
            TiqqunSurfaceLayout(TORAH_SURFACE, contentTop = 0f, columnIndex = 0, rowCount = 42),
            TiqqunSurfaceLayout(HAFTARAH_SURFACE, haftarahTop, columnIndex = 2, rowCount = 28),
        )

        val place = captureTiqqunHeldPlace(surfaces, sharedScroll) { rowCount ->
            TiqqunRowGeometry(HANDLE, OLD_TOP, OLD_ROW_HEIGHT, rowCount)
        }

        val held = place ?: error("no row was captured")
        assertEquals(HAFTARAH_SURFACE, held.surfaceId)
        assertEquals(2, held.columnIndex)
        assertEquals(6, held.rowIndex)
        assertEquals(7f, held.rowViewportOffset, TOLERANCE)
        val restored = restoreTiqqunScrollValue(
            held,
            contentTop = 1200f,
            geometry = TiqqunRowGeometry(HANDLE, NEW_TOP, NEW_ROW_HEIGHT, held.rowCount),
        )
        assertEquals((1200f + HANDLE + NEW_TOP + 6 * NEW_ROW_HEIGHT - 7f).roundToInt(), restored)
    }

    /** Torah surfaces accumulate their measured blocks in reading order beneath the division header. */
    @Test
    fun contentTopAccumulatesMeasuredTorahBlocksAndHaftarahIntro() {
        val registry = TiqqunSurfaceRegistry()
        registry.divisionHeaderHeightPx = 24
        registry.torahBlockHeights[TORAH_ZERO] = 500
        registry.torahBlockHeights[TORAH_ONE] = 700
        registry.haftarahIntroHeightPx = 80
        val continuity = continuity(registry)

        assertEquals(24f, continuity.contentTop(TORAH_ZERO), TOLERANCE)
        assertEquals(524f, continuity.contentTop(TORAH_ONE), TOLERANCE)
        assertEquals(1304f, continuity.contentTop(HAFTARAH_SURFACE), TOLERANCE)
    }

    /** Before measurement a Torah block falls back to the fixed stage height rather than zero. */
    @Test
    fun unmeasuredTorahBlocksUseTheStageHeightFallback() {
        val registry = TiqqunSurfaceRegistry()
        registry.divisionHeaderHeightPx = 24
        val continuity = continuity(registry)

        assertEquals(24f, continuity.contentTop(TORAH_ZERO), TOLERANCE)
        assertEquals(324f, continuity.contentTop(TORAH_ONE), TOLERANCE)
    }

    /** A scroll title stands outside the parchment stage, so row geometry starts beneath it. */
    @Test
    fun contentTopSkipsMeasuredScrollTitles() {
        val registry = TiqqunSurfaceRegistry()
        registry.divisionHeaderHeightPx = 24
        registry.torahTitleHeights[TORAH_ZERO] = 40
        registry.torahTitleHeights[TORAH_ONE] = 52
        registry.torahBlockHeights[TORAH_ZERO] = 500
        val continuity = continuity(registry)

        assertEquals(64f, continuity.contentTop(TORAH_ZERO), TOLERANCE)
        assertEquals(576f, continuity.contentTop(TORAH_ONE), TOLERANCE)
    }

    /** Peeking is row-scoped, toggles off on the same row, and closes when the whole view changes. */
    @Test
    fun peekShowsOneVocalizedRowAndClosesWithTheView() {
        val state = TiqqunState(InMemoryPreferenceStore())

        state.togglePeek(TORAH_SURFACE, 6, 31)
        assertEquals(31, state.peekedRow?.rowIndex)
        assertEquals(6, state.peekedRow?.columnNumber)
        assertEquals(TORAH_SURFACE, state.peekedRow?.surfaceId)
        state.togglePeek(TORAH_SURFACE, 6, 32)
        assertEquals(32, state.peekedRow?.rowIndex)
        state.togglePeek(TORAH_SURFACE, 6, 32)
        assertNull(state.peekedRow)

        state.togglePeek(TORAH_SURFACE, 6, 31)
        state.choose(TiqqunView.POINTED)
        assertNull(state.peekedRow)
    }

}

private const val HANDLE = 30f
private const val OLD_TOP = 16f
private const val NEW_TOP = 32f
private const val OLD_ROW_HEIGHT = 15.5f
private const val NEW_ROW_HEIGHT = 31f
private const val TOLERANCE = 0.01f
private const val HAFTARAH_SURFACE = "haftara-ashkenazi"
private const val TORAH_SURFACE = "torah"
private const val TORAH_ZERO = "torah-0"
private const val TORAH_ONE = "torah-1"

private fun continuity(registry: TiqqunSurfaceRegistry) = TiqqunContinuityController(
    torahScrolls = listOf(
        TiqqunTorahScrollData(TORAH_ZERO, emptyList(), title = null, scrollIndex = 0, columns = emptyList()),
        TiqqunTorahScrollData(TORAH_ONE, emptyList(), title = null, scrollIndex = 1, columns = emptyList()),
    ),
    haftarahScrolls = emptyList(),
    torahPagers = emptyMap(),
    scroll = ScrollState(0),
    registry = registry,
    metrics = TiqqunMetrics(
        handle = HANDLE,
        rowHeight = OLD_ROW_HEIGHT,
        topMargin = OLD_TOP,
        torahStageHeight = 300f,
    ),
)

private fun scrollWord(inUnit: Boolean, segmentIndex: Int = 0): ScrollWord {
    val segment = PasukSegment(PasukSegment.Type.QRI, "א", pairedOffset = null)
    val pasuk = Pasuk(perekId = 1, pasukNum = 1, text = "א", segments = listOf(segment, segment))
    return ScrollWord(ScrollCoordinate(1, 1, segmentIndex), "א", special = null, inUnit = inUnit, pasuk = pasuk)
}
