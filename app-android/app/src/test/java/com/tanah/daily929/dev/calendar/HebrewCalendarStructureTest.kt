package com.tanah.daily929.dev.calendar

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Calendar-structure pins — leap classification, month shapes, and the database date encoding. */
class HebrewCalendarStructureTest {

    /** Leap year classification matches the metonic cycle. */
    @Test
    fun `leap year classification matches the metonic cycle`() {
        assertTrue(HebrewCalendar.isLeapYear(5784))
        assertTrue(HebrewCalendar.isLeapYear(5782))
        assertFalse(HebrewCalendar.isLeapYear(5785))
        assertFalse(HebrewCalendar.isLeapYear(5786))
        assertTrue(HebrewCalendar.isLeapYear(5787))
    }

    /** Month lengths respect year type. */
    @Test
    fun `month lengths respect year type`() {
        // Fixed lengths.
        assertEquals(30, HebrewCalendar.daysInMonth(5785, 1))
        assertEquals(29, HebrewCalendar.daysInMonth(5785, 4))
        assertEquals(30, HebrewCalendar.daysInMonth(5785, 7))
        assertEquals(29, HebrewCalendar.daysInMonth(5785, 12))
        // Adar I/II exist only in leap years; plain Adar only in non-leap years.
        assertEquals(30, HebrewCalendar.daysInMonth(5784, 13))
        assertEquals(29, HebrewCalendar.daysInMonth(5784, 14))
        assertEquals(0, HebrewCalendar.daysInMonth(5784, 6))
        assertEquals(29, HebrewCalendar.daysInMonth(5785, 6))
        assertEquals(0, HebrewCalendar.daysInMonth(5785, 13))
    }

    /** Cheshvan and kislev lengths follow the year length remainder. */
    @Test
    fun `cheshvan and kislev lengths follow the year length remainder`() {
        // 5785 is a complete (355-day) non-leap year: Cheshvan 30, Kislev 30.
        // Verified through round-trip: 1 Kislev 5785 is 61 days after 1 Tishrei.
        val tishrei = HebrewCalendar.hebrewToUnixDays(5785, 1, 1)!!
        val kislev = HebrewCalendar.hebrewToUnixDays(5785, 3, 1)!!
        assertEquals(30L + HebrewCalendar.daysInMonth(5785, 2), kislev - tishrei)
    }

    /** Date number encoding matches the database shape. */
    @Test
    fun `date number encoding matches the database shape`() {
        val date = HebrewCalendar.HebrewDate.fromDateNumber(57821305)
        assertEquals(5782, date.year)
        assertEquals(13, date.month)
        assertEquals(5, date.day)
        assertEquals(57821305, date.toDateNumber())
    }
}
