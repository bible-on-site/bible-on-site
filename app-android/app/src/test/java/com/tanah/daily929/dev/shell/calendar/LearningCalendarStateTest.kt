package com.tanah.daily929.dev.shell.calendar

import com.tanah.daily929.dev.calendar.learning.CalendarMonth
import com.tanah.daily929.dev.calendar.learning.CalendarSelection
import com.tanah.daily929.dev.calendar.learning.CalendarViewMode
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test

private val SELECTION = CalendarSelection(CalendarViewMode.CYCLE, CalendarMonth(5786, 2), 1)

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
        state.restore("2,5786,2,1,7,30")

        assertEquals(SELECTION, state.selection)
        assertEquals(7, state.listState.firstVisibleItemIndex)
        assertEquals(30, state.listState.firstVisibleItemScrollOffset)
        assertEquals("2,5786,2,1,7,30", state.save())
    }

    /** Missing or malformed payloads leave a fresh calendar. */
    @Test
    fun `unusable payloads are ignored`() {
        val state = LearningCalendarState()

        listOf(null, "", "1,2", "9,5786,2,0,0,0").forEach(state::restore)

        assertNull(state.selection)
        assertNull(state.save())
    }
}
