package com.tanah.daily929.dev.calendar.learning

import com.tanah.daily929.dev.calendar.HebrewCalendar
import com.tanah.daily929.dev.calendar.learning.CalendarFixtures.date
import com.tanah.daily929.dev.calendar.learning.CalendarFixtures.policy
import com.tanah.daily929.dev.catalog.LearningDayStatus
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private fun month(year: Int, month: Int) = CalendarMonth(year, month)

/** Range, buttons and pickers. */
class LearningCalendarNavigationTest {

    private val policy = policy()
    private val initial = policy.initialSelection()

    /** The next cycle becomes available on its Hebrew anniversary, not the day before. */
    @Test
    fun `calendar export is limited to the current cycle and the next after its opening date`() {
        val current = CalendarSelection(CalendarViewMode.CYCLE, initial.month, 1)
        val next = current.copy(cycle = 2)
        assertTrue(policy.canExport(current))
        assertTrue(policy.canExport(initial))
        assertFalse(policy.canExport(next))
        assertFalse(policy.canExport(current.copy(cycle = null)))
        val opens = HebrewCalendar.HebrewDate.fromDateNumber(policy.nextCycle.startDate).let {
            val year = it.year - 1
            val month = it.month.takeIf { month -> month in HebrewCalendar.monthOrder(year) } ?: HebrewCalendar.ADAR
            val day = minOf(it.day, HebrewCalendar.daysInMonth(year, month))
            requireNotNull(HebrewCalendar.hebrewToUnixDays(year, month, day))
        }
        assertFalse(policy(opens - CalendarFixtures.start - 1).canExport(next))
        assertTrue(policy(opens - CalendarFixtures.start).canExport(next))
    }

    /** The range runs from the first cycle's Hebrew year to the next cycle's end. */
    @Test
    fun `range spans the first year through the next cycle`() {
        assertEquals(month(5786, HebrewCalendar.TISHREI), policy.minMonth)
        assertEquals(CalendarMonth.of(date(2600)), policy.maxMonth)
        assertEquals(2, policy.nextCycle.number)
        assertEquals(CalendarSelection(CalendarViewMode.MONTH, month(5786, HebrewCalendar.CHESHVAN)), initial)
    }

    /** Month buttons cross years and stop at the range edges. */
    @Test
    fun `month navigation crosses years and stops at the edges`() {
        val first = policy.goBack(initial)
        assertEquals(month(5786, HebrewCalendar.TISHREI), first.month)
        assertFalse(policy.canGoBack(first))
        assertEquals(month(5785, HebrewCalendar.ELUL), first.month.previous())
        assertEquals(month(5787, HebrewCalendar.TISHREI), month(5786, HebrewCalendar.ELUL).next())
        val last = initial.copy(month = policy.maxMonth)
        assertFalse(policy.canGoForward(last))
        assertEquals(last, policy.goForward(last))
        assertTrue(policy.canGoForward(initial))
    }

    /** Adar variants map onto the month the target year has. */
    @Test
    fun `year choice keeps the month across Adar variants`() {
        assertFalse(HebrewCalendar.isLeapYear(5786))
        assertTrue(HebrewCalendar.isLeapYear(5787))
        val adar = initial.copy(month = month(5786, HebrewCalendar.ADAR))
        val leap = policy.selectYear(adar, 5787)
        assertEquals(month(5787, HebrewCalendar.ADAR_TWO), leap.month)
        val adarOne = leap.copy(month = month(5787, HebrewCalendar.ADAR_ONE))
        assertEquals(month(5788, HebrewCalendar.ADAR), policy.selectYear(adarOne, 5788).month)
        assertEquals(13, policy.months(5787).size)
        assertEquals(12, policy.months(5786).size)
    }

    /** Year view buttons move by year. */
    @Test
    fun `year view moves by year within the range`() {
        val year = policy.selectView(initial, CalendarViewMode.YEAR)
        assertFalse(policy.canGoBack(year))
        assertEquals(5787, policy.goForward(year).month.year)
        assertEquals(5786, policy.goBack(policy.goForward(year)).month.year)
    }

    /** The cycle view adopts the displayed cycle and stops at the next one. */
    @Test
    fun `cycle view starts at the displayed cycle and is bounded`() {
        val cycle = policy.selectView(initial, CalendarViewMode.CYCLE)
        assertEquals(1, cycle.cycle)
        assertFalse(policy.canGoBack(cycle))
        val next = policy.goForward(cycle)
        assertEquals(2, next.cycle)
        assertFalse(policy.canGoForward(next))
        val firstMonth = CalendarMonth.of(policy.schedule.cycle(1).startDate)
        assertEquals(cycle.copy(month = firstMonth), policy.goBack(next))
        assertEquals(2, policy.selectCycle(cycle, 9).cycle)
        assertTrue(policy.displayedCycle(next)!!.projected)
    }

    /** Picking a cycle from the month view jumps to its first month. */
    @Test
    fun `cycle picker jumps to the cycle start outside the cycle view`() {
        val picked = policy.selectCycle(initial, 2)
        assertEquals(CalendarMonth.of(date(1302)), picked.month)
        assertNull(picked.cycle)
        // The start month opens inside cycle 1, which therefore stays the displayed cycle.
        assertEquals(1, policy.selectView(picked, CalendarViewMode.CYCLE).cycle)
    }

    /** Today returns to the current month and cycle without leaving the view. */
    @Test
    fun `today restores the current month and cycle`() {
        val away = policy.goForward(policy.selectView(initial, CalendarViewMode.CYCLE))
            .copy(month = policy.maxMonth)
        assertEquals(CalendarSelection(CalendarViewMode.CYCLE, initial.month, 1), policy.goToToday(away))
    }

    /** During a gap the upcoming cycle is the last reachable one. */
    @Test
    fun `gap between cycles targets the upcoming cycle`() {
        val gap = policy(1300)
        assertNull(gap.currentCycle)
        assertEquals(2, gap.nextCycle.number)
        assertEquals(2, gap.goToToday(gap.initialSelection()).cycle)
    }

    /** Days after the last reachable cycle are unscheduled. */
    @Test
    fun `cycles past the next one are hidden`() {
        val month = CalendarMonth.of(date(2 * 1302L + 14))
        val days = policy.days(month).filterNotNull().filter { it.dateNumber >= date(2 * 1302L) }
        assertTrue(days.isNotEmpty())
        assertTrue(days.all { it.status == LearningDayStatus.NONE && it.perekId == null && !it.projected })
    }

    /** A month grid starts with blanks up to the weekday of the first. */
    @Test
    fun `month days are padded to the first weekday`() {
        val month = month(5786, HebrewCalendar.CHESHVAN)
        val days = policy.days(month)
        val blanks = days.takeWhile { it == null }.size
        assertEquals(blanks, days.filterNotNull().first().dayOfWeek)
        assertEquals(HebrewCalendar.daysInMonth(5786, HebrewCalendar.CHESHVAN), days.size - blanks)
    }
}
