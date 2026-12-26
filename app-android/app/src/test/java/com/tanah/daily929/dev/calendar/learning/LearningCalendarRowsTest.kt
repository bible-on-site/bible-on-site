package com.tanah.daily929.dev.calendar.learning

import com.tanah.daily929.dev.calendar.HebrewCalendar
import com.tanah.daily929.dev.calendar.learning.CalendarFixtures.catalog
import com.tanah.daily929.dev.calendar.learning.CalendarFixtures.date
import com.tanah.daily929.dev.calendar.learning.CalendarFixtures.policy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Scroll rows and the targets of the pickers and Today. */
class LearningCalendarRowsTest {

    private val policy = policy()
    private val year = policy.selectView(policy.initialSelection(), CalendarViewMode.YEAR)
    private val cycle = policy.selectView(policy.initialSelection(), CalendarViewMode.CYCLE)

    /** Week rows match the rendered weeks and every key is distinct. */
    @Test
    fun `rows match the weeks of each month with unique keys`() {
        val rows = policy.rows(year)

        policy.months(5786).forEach { month ->
            val weeks = calendarWeeks(policy.days(month), catalog, policy.today)
            assertEquals(weeks.size, rows.count { it is CalendarRow.Week && it.month == month })
        }
        assertEquals(rows.size, rows.map { it.key }.toSet().size)
        assertTrue(policy.rows(policy.initialSelection()).all { it is CalendarRow.Week })
    }

    /** A picked month is scrolled to its heading in the grouped views. */
    @Test
    fun `picked month reveals its heading`() {
        val month = CalendarMonth(5786, HebrewCalendar.ADAR)
        for (selection in listOf(year, cycle)) {
            val revealed = policy.revealMonth(selection, month)
            val rows = policy.rows(revealed)

            assertEquals(CalendarRow.Heading(month), rows[rows.revealIndex(month)])
        }
    }

    /** A month outside the shown cycle switches to the cycle that has it. */
    @Test
    fun `picked month outside the cycle switches cycle`() {
        val month = CalendarMonth.of(date(1302 + 200))

        val revealed = policy.revealMonth(cycle, month)

        assertEquals(2, revealed.cycle)
        assertTrue(month in policy.rows(revealed).map { it.month })
        assertEquals(1, policy.revealMonth(revealed, cycle.month).cycle)
    }

    /** A month before the first cycle starts shows that cycle from its start. */
    @Test
    fun `picked month before any cycle shows the upcoming one`() {
        val later = policy.selectCycle(cycle, 2)

        val revealed = policy.revealMonth(later, policy.minMonth)

        assertEquals(1, revealed.cycle)
        assertEquals(0, policy.rows(revealed).revealIndex(revealed.month))
    }

    /** A new cycle opens at its start, even when the viewed month is also its last. */
    @Test
    fun `picked cycle opens at its first month`() {
        val lastMonth = CalendarMonth.of(policy.schedule.cycle(1).endDate)
        val later = policy.selectCycle(cycle, 2).copy(month = lastMonth)

        val picked = policy.selectCycle(later, 1)

        assertEquals(CalendarMonth.of(policy.schedule.cycle(1).startDate), picked.month)
        assertEquals(0, policy.rows(picked).revealIndex(picked.month))
    }

    /** Today lands just above its week in every view. */
    @Test
    fun `today reveals its week`() {
        val later = policy(100)
        for (view in CalendarViewMode.entries) {
            val selection = later.goToToday(later.selectView(later.initialSelection(), view))
            val rows = later.rows(selection)
            val target = rows.revealIndex(selection.month, later.today)

            val shown = rows.subList(target, target + 2).filterIsInstance<CalendarRow.Week>().any { row ->
                calendarWeeks(later.days(row.month), catalog, later.today)[row.index].any { it?.isToday == true }
            }
            assertTrue(view.name, shown)
        }
    }
}
