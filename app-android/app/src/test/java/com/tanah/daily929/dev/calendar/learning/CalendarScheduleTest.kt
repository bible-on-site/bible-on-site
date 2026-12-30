package com.tanah.daily929.dev.calendar.learning

import com.tanah.daily929.dev.calendar.learning.CalendarFixtures.date
import com.tanah.daily929.dev.calendar.learning.CalendarFixtures.schedule
import com.tanah.daily929.dev.catalog.LearningDayStatus
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Cycle lookup and reviewed-week coverage. */
class CalendarScheduleTest {

    /** Cycles are confirmed from data and projected every 1302 days. */
    @Test
    fun `cycles come from data then project by cadence`() {
        assertEquals(StudyCycle(1, date(0), date(1298), false), schedule.cycle(1))
        assertEquals(StudyCycle(2, date(1302), date(2600), true), schedule.cycle(2))
    }

    /** Dates before the program or in a gap have no cycle. */
    @Test
    fun `date lookup skips gaps and finds the upcoming cycle`() {
        assertNull(schedule.cycleForDate(date(-1)))
        assertNull(schedule.cycleForDate(date(1299)))
        assertNull(schedule.cycleForDate(date(1302 + 1299)))
        assertEquals(1, schedule.cycleForDate(date(1298))?.number)
        assertEquals(2, schedule.cycleForDate(date(1302))?.number)
        assertEquals(1, schedule.cycleForDateOrUpcoming(date(-1)).number)
        assertEquals(2, schedule.cycleForDateOrUpcoming(date(1300)).number)
        assertEquals(3, schedule.cycleForDateOrUpcoming(date(1302 + 1300)).number)
    }

    /** Friday and Shabbat review the perakim of their week. */
    @Test
    fun `confirmed weekend lists the studied week`() {
        val friday = schedule.calendarDay(date(12))

        assertEquals(LearningDayStatus.REVIEW, friday.status)
        assertEquals(10, friday.perekId)
        assertEquals(listOf(6, 7, 8, 9, 10), friday.reviewPerekIds)
        assertEquals(friday.reviewPerekIds, schedule.calendarDay(date(13)).reviewPerekIds)
        assertTrue(schedule.calendarDay(date(11)).reviewPerekIds.isEmpty())
        assertFalse(friday.projected)
    }

    /** Projected weeks are flagged and list their arithmetic perakim. */
    @Test
    fun `projected weekend is estimated and lists its week`() {
        val friday = schedule.calendarDay(date(1302 + 5))

        assertTrue(friday.projected)
        assertEquals(listOf(1, 2, 3, 4, 5), friday.reviewPerekIds)
        assertEquals(5, friday.perekId)
    }
}
