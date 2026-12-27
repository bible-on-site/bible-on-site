package com.tanah.daily929.dev.shell.calendar

import com.tanah.daily929.dev.articles.ArticleListPolicy.LearningDate
import com.tanah.daily929.dev.calendar.learning.CalendarMonth
import com.tanah.daily929.dev.calendar.learning.CalendarSelection
import com.tanah.daily929.dev.calendar.learning.CalendarViewMode
import org.junit.Assert.assertEquals
import org.junit.Test

/** The calendar's date context for the article panel. */
class CalendarArticleDatesTest {
    private val today = LearningDate(2, 8, 33)
    private val chosen = LearningDate(2, 7, 33)

    /** A selected date is available immediately to the perek that opens. */
    @Test
    fun `opening a perek records its date before navigation and prefers it over today`() {
        val state = LearningCalendarState()
        state.openDay(chosen.month, chosen.day, chosen.scheduledPerek) { perek ->
            assertEquals(chosen.scheduledPerek, perek)
            assertEquals(listOf(chosen, today), state.learningDates(today, perek))
        }
        assertEquals(listOf(chosen, today), state.learningDates(today, null))
        assertEquals(listOf(today), state.learningDates(today, 34))
    }

    /** Missing dates and duplicate dates do not produce spurious overrides. */
    @Test
    fun `no dates yields an empty list and today's date is not duplicated`() {
        val state = LearningCalendarState()
        assertEquals(emptyList<LearningDate>(), state.learningDates(null, today.scheduledPerek))
        state.openDay(today.month, today.day, today.scheduledPerek) {}
        assertEquals(listOf(today), state.learningDates(today, today.scheduledPerek))
    }

    /** Restoration does not depend on the schedule being loaded. */
    @Test
    fun `the selected date survives recreation without a schedule`() {
        val state = LearningCalendarState()
        state.show(CalendarSelection(CalendarViewMode.MONTH, CalendarMonth(5786, 2)))
        state.openDay(chosen.month, chosen.day, chosen.scheduledPerek) {}
        val recreated = LearningCalendarState().apply { restore(state.save()) }
        assertEquals(listOf(chosen), recreated.learningDates(null, chosen.scheduledPerek))
    }
}
