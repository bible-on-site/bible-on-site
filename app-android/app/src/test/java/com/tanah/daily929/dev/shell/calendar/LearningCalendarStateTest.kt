package com.tanah.daily929.dev.shell.calendar

import androidx.compose.ui.graphics.Color
import com.tanah.daily929.dev.calendar.learning.CalendarMonth
import com.tanah.daily929.dev.calendar.learning.CalendarSelection
import com.tanah.daily929.dev.calendar.learning.CalendarViewMode
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test

private val SELECTION = CalendarSelection(CalendarViewMode.CYCLE, CalendarMonth(5786, 2), 1)
private const val SAVED = "2,5786,2,1,7,30,0"

/** View and scroll position kept across navigation. */
class LearningCalendarStateTest {

    /** Re-showing the same period keeps the scroll position; a new one starts at the top. */
    @Test
    fun `scroll position lasts as long as the period`() {
        val state = LearningCalendarState()
        state.show(SELECTION)
        val scroll = state.listState

        state.show(SELECTION.copy())
        assertSame(scroll, state.listState)

        state.show(SELECTION.copy(cycle = 2))
        assertNotSame(scroll, state.listState)
    }

    /** Recreation restores view, month, cycle and scroll. */
    @Test
    fun `saved state restores the view and scroll position`() {
        val state = LearningCalendarState()
        state.restore(SAVED)

        assertEquals(SELECTION, state.selection)
        assertEquals(7, state.listState.firstVisibleItemIndex)
        assertEquals(30, state.listState.firstVisibleItemScrollOffset)
        assertEquals(SAVED, state.save())
    }

    /** Missing or malformed payloads leave a fresh calendar. */
    @Test
    fun `unusable payloads are ignored`() {
        val state = LearningCalendarState()

        listOf(null, "", "1,2", "9,5786,2,0,0,0,0").forEach(state::restore)

        assertNull(state.selection)
        assertNull(state.save())
    }

    /** A revealed row is scrolled to, past the controls when they are in the list. */
    @Test
    fun `reveal scrolls to the date row`() {
        val state = LearningCalendarState()
        state.reveal(SELECTION, 9)
        assertEquals(SELECTION, state.selection)
        assertEquals(9, state.listState.firstVisibleItemIndex)

        state.layOut(1)
        state.reveal(SELECTION, 9)
        assertEquals(10, state.listState.firstVisibleItemIndex)

        state.reveal(SELECTION, 0)
        assertEquals(0, state.listState.firstVisibleItemIndex)
    }

    /** Revealing the period already shown scrolls back to the row, as Today does. */
    @Test
    fun `reveal scrolls again within the same period`() {
        val state = LearningCalendarState()
        state.reveal(SELECTION, 9)
        val first = state.listState

        state.reveal(SELECTION, 9)
        state.show(SELECTION)

        assertNotSame(first, state.listState)
        assertEquals(9, state.listState.firstVisibleItemIndex)
    }

    /** Moving the controls in or out of the list keeps the same date row on top. */
    @Test
    fun `layout changes keep the top date row`() {
        val state = LearningCalendarState()
        state.restore(SAVED)

        state.layOut(1)
        assertEquals(8, state.listState.firstVisibleItemIndex)
        assertEquals(30, state.listState.firstVisibleItemScrollOffset)
        assertEquals("2,5786,2,1,8,30,1", state.save())

        state.layOut(0)
        assertEquals(7, state.listState.firstVisibleItemIndex)
    }

    /** At the top, or while the controls are on top, the list stays at its start. */
    @Test
    fun `layout changes at the top stay at the top`() {
        val state = LearningCalendarState()
        state.layOut(1)
        assertEquals(0, state.listState.firstVisibleItemIndex)

        state.restore("2,5786,2,1,0,40,1")
        state.layOut(0)
        assertEquals(0, state.listState.firstVisibleItemIndex)
        assertEquals(0, state.listState.firstVisibleItemScrollOffset)
    }

    /** Month and grouped-mini-month cells keep the distinct MAUI dimensions and typography. */
    @Test
    fun `month and mini month visual metrics follow the reference grid`() {
        val month = calendarGridMetrics(CalendarGridStyle.MONTH)
        assertEquals(58, month.cellHeightDp)
        assertEquals(6, month.cornerDp)
        assertEquals(2, month.innerPaddingDp)
        assertEquals(14, month.weekdayFontSp)
        assertEquals(15, month.dayFontSp)
        assertEquals(10, month.sourceFontSp)
        assertEquals(9, month.reviewFontSp)

        val mini = calendarGridMetrics(CalendarGridStyle.MINI)
        assertEquals(26, mini.cellHeightDp)
        assertEquals(4, mini.cornerDp)
        assertEquals(1, mini.innerPaddingDp)
        assertEquals(9, mini.weekdayFontSp)
        assertEquals(11, mini.dayFontSp)
        assertEquals(9, mini.sourceFontSp)
        assertEquals(8, mini.reviewFontSp)
    }

    /** The cell surfaces and state strokes use the exact MAUI light and dark palette. */
    @Test
    fun `calendar palette follows the reference light and dark colors`() {
        val light = learningCalendarPalette(dark = false)
        assertEquals(Color(0xFFF8FAFC), light.learningSurface)
        assertEquals(Color(0xFFACACAC), light.outline)
        assertEquals(Color(0xFF1552AC), light.today)
        assertEquals(Color(0xFF212121), light.text)
        assertEquals(Color(0xFF4A4A4A), light.secondaryText)
        assertEquals(Color(0xFF6E6E6E), light.reviewText)

        val dark = learningCalendarPalette(dark = true)
        assertEquals(Color(0xFF1A1F2E), dark.learningSurface)
        assertEquals(Color(0xFF4A4A4A), dark.outline)
        assertEquals(Color(0xFFAACBFF), dark.today)
        assertEquals(Color(0xFFE1E1E1), dark.text)
        assertEquals(Color(0xFFACACAC), dark.secondaryText)
        assertEquals(Color(0xFF919191), dark.reviewText)
    }
}
