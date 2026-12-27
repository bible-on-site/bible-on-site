package com.tanah.daily929.dev.shell.calendar

import com.tanah.daily929.dev.articles.ArticleListPolicy.LearningDate
import com.tanah.daily929.dev.calendar.HebrewCalendar
import com.tanah.daily929.dev.calendar.HebrewCalendar.HebrewDate
import com.tanah.daily929.dev.calendar.learning.CalendarFixtures
import com.tanah.daily929.dev.calendar.learning.CalendarMonth
import com.tanah.daily929.dev.calendar.learning.CalendarSelection
import com.tanah.daily929.dev.calendar.learning.CalendarViewMode
import com.tanah.daily929.dev.calendar.learning.calendarWeeks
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

    /** Each numeral in a merged review cell carries its own Hebrew date to the same perek. */
    @Test
    fun `Friday and Shabbat in one review cell open the same perek with separate dates`() {
        val friday = CalendarFixtures.date(12)
        val shabbat = CalendarFixtures.date(13)
        val policy = CalendarFixtures.policy(13)
        val days = policy.days(CalendarMonth.of(shabbat))
        val weeks = calendarWeeks(days, CalendarFixtures.catalog, shabbat)
        val cell = weeks.flatten().filterNotNull().single { it.isToday }
        val perek = requireNotNull(cell.perekId)
        val state = LearningCalendarState()
        listOf(friday to cell.date, shabbat to requireNotNull(cell.shabbatDate)).forEach { (expected, date) ->
            val hebrew = HebrewDate.fromDateNumber(expected)
            state.openDay(date.month, date.day, perek) {
                assertEquals(listOf(LearningDate(hebrew.month, hebrew.day, perek)), state.learningDates(null, it))
            }
        }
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

    /** Leap-year Adar II uses uniform month 14 and is a valid saved article date. */
    @Test
    fun `Adar II article context survives calendar recreation`() {
        val adarTwo = LearningDate(HebrewCalendar.ADAR_TWO, 15, chosen.scheduledPerek)
        val state = LearningCalendarState()
        state.show(CalendarSelection(CalendarViewMode.MONTH, CalendarMonth(5787, adarTwo.month)))
        state.openDay(adarTwo.month, adarTwo.day, adarTwo.scheduledPerek) {}
        val recreated = LearningCalendarState().apply { restore(state.save()) }
        assertEquals(listOf(adarTwo), recreated.learningDates(null, adarTwo.scheduledPerek))
    }
}
