package com.tanah.daily929.dev.calendar.learning

import com.tanah.daily929.dev.calendar.learning.CalendarFixtures.catalog
import com.tanah.daily929.dev.calendar.learning.CalendarFixtures.date
import com.tanah.daily929.dev.calendar.learning.CalendarFixtures.schedule
import java.time.Instant
import java.util.TimeZone
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Learning-date and calendar-cell parity across clock and schedule boundaries. */
class LearningCalendarParityTest {
    /** A non-Jerusalem device does not use its local day boundary. */
    @Test
    fun `Los Angeles calendar marks the next Hebrew date after Jerusalem tzeit`() {
        val original = TimeZone.getDefault()
        try {
            TimeZone.setDefault(TimeZone.getTimeZone("America/Los_Angeles"))
            val before = todayCell(Instant.parse("2025-10-27T14:00:00Z"))
            val after = todayCell(Instant.parse("2025-10-27T17:00:00Z"))

            assertEquals(date(1), before.date.toDateNumber())
            assertEquals(date(2), after.date.toDateNumber())
            assertTrue(after.todayDescription().endsWith("(היום)"))
        } finally {
            TimeZone.setDefault(original)
        }
    }

    /** Both weekend dates target Thursday while describing the whole study week. */
    @Test
    fun `both weekend dates keep Thursday and the five perakim studied that week`() {
        val thursday = schedule.calendarDay(date(4))
        for (offset in 5L..6L) {
            val day = schedule.calendarDay(date(offset))
            assertEquals(thursday.perekId, day.perekId)
            assertEquals(listOf(1, 2, 3, 4, 5), day.reviewPerekIds)
        }
        val weekend = cellAt(date(6))
        assertEquals("בראשית א-ה", weekend.source)
        val shabbat = checkNotNull(weekend.shabbatDate)
        assertTrue(weekend.shabbatDescription(shabbat).endsWith("חזרה: בראשית א-ה"))
    }

    /** Confirmed dates and unscheduled gaps do not look projected. */
    @Test
    fun `only projected dates have an estimated marker and description`() {
        val projected = cellAt(date(1302))
        val confirmed = cellAt(date(0))
        val gap = cellAt(date(1299))

        assertTrue(projected.dayLabel(projected.date).endsWith("*"))
        assertTrue(projected.description.endsWith("(משוער)"))
        for (cell in listOf(confirmed, gap)) {
            assertFalse(cell.dayLabel(cell.date).endsWith("*"))
            assertFalse(cell.description.contains("משוער"))
        }
    }
}

private fun todayCell(instant: Instant): CalendarCell = cellAt(jerusalemLearningDate(instant.toEpochMilli()))

private fun cellAt(today: Int): CalendarCell {
    val month = CalendarMonth.of(today)
    val policy = LearningCalendarPolicy(schedule, today)
    return calendarWeeks(policy.days(month), catalog, today).flatten().filterNotNull().single { it.isToday }
}
