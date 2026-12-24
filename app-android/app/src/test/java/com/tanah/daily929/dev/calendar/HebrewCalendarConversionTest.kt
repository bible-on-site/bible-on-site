package com.tanah.daily929.dev.calendar

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import com.tanah.daily929.dev.calendar.GregorianCivilArithmetic.GregorianDate

/** Hebrew-to-Gregorian conversion pins for the deterministic calendar arithmetic. */
class HebrewCalendarConversionTest {

    /** Documented Rosh Hashanah dates pin the molad arithmetic against public history. */
    @Test
    fun `first of Tishrei converts to documented Gregorian dates`() {
        val cases = listOf(
            Triple(5784, 2023, 9 to 16),
            Triple(5785, 2024, 10 to 3),
            Triple(5786, 2025, 9 to 23),
            Triple(5787, 2026, 9 to 12),
            Triple(5788, 2027, 10 to 2),
        )
        for ((hebrewYear, gregorianYear, monthDay) in cases) {
            val unixDays = HebrewCalendar.hebrewToUnixDays(hebrewYear, 1, 1)
            val gregorian = GregorianCivilArithmetic.unixDaysToGregorian(unixDays!!)
            assertEquals(
                "1 Tishrei $hebrewYear",
                GregorianDate(gregorianYear, monthDay.first, monthDay.second),
                gregorian,
            )
        }
    }

    /** Pesach and Purim dates pin month mapping in leap and non-leap years. */
    @Test
    fun `festival dates convert to documented Gregorian dates`() {
        // 15 Nisan 5784 — first day of Pesach 2024.
        assertEquals(
            GregorianDate(2024, 4, 23),
            GregorianCivilArithmetic.unixDaysToGregorian(HebrewCalendar.hebrewToUnixDays(5784, 7, 15)!!),
        )
        // 14 Adar II 5784 — Purim of the leap year 5784.
        assertEquals(
            GregorianDate(2024, 3, 24),
            GregorianCivilArithmetic.unixDaysToGregorian(HebrewCalendar.hebrewToUnixDays(5784, 14, 14)!!),
        )
        // 14 Adar 5785 — Purim of the non-leap year 5785.
        assertEquals(
            GregorianDate(2025, 3, 14),
            GregorianCivilArithmetic.unixDaysToGregorian(HebrewCalendar.hebrewToUnixDays(5785, 6, 14)!!),
        )
    }

    /** The bundled schedule's cycle starts pin the uniform-month encoding of the database. */
    @Test
    fun `documented cycle starts land on their Gregorian Sundays`() {
        // 29 Kislev 5775 = 2014-12-21, the first cycle's Sunday start.
        val first = HebrewCalendar.hebrewToUnixDays(5775, 3, 29)!!
        assertEquals(GregorianDate(2014, 12, 21), GregorianCivilArithmetic.unixDaysToGregorian(first))
        assertEquals(HebrewCalendar.SUNDAY, HebrewCalendar.dayOfWeek(first))

        // 5 Adar I 5782 = 2022-02-06 — pins the leap-year Adar I uniform month.
        val cycleFour = HebrewCalendar.hebrewToUnixDays(5782, 13, 5)!!
        assertEquals(GregorianDate(2022, 2, 6), GregorianCivilArithmetic.unixDaysToGregorian(cycleFour))
        assertEquals(HebrewCalendar.SUNDAY, HebrewCalendar.dayOfWeek(cycleFour))
    }

    /** Invalid dates do not convert. */
    @Test
    fun `invalid dates do not convert`() {
        assertNull(HebrewCalendar.hebrewToUnixDays(5785, 13, 1))
        assertNull(HebrewCalendar.hebrewToUnixDays(5785, 1, 31))
        assertNull(HebrewCalendar.hebrewToUnixDays(5785, 4, 30))
        assertNull(HebrewCalendar.hebrewToUnixDays(5785, 1, 0))
    }

    /** Round trip across the schedule era is stable. */
    @Test
    fun `round trip across the schedule era is stable`() {
        // Cycle 1 start through far future projected cycles.
        var unixDays = HebrewCalendar.hebrewToUnixDays(5775, 3, 29)!!
        val end = unixDays + 1302L * 30
        while (unixDays < end) {
            val hebrew = HebrewCalendar.unixDaysToHebrew(unixDays)
            assertEquals(
                "round trip at unix day $unixDays",
                unixDays,
                HebrewCalendar.hebrewToUnixDays(hebrew.year, hebrew.month, hebrew.day),
            )
            unixDays += 37
        }
    }

    /** Gregorian conversion round trips. */
    @Test
    fun `gregorian conversion round trips`() {
        val cases = listOf(
            GregorianDate(1970, 1, 1),
            GregorianDate(2000, 2, 29),
            GregorianDate(2024, 10, 3),
            GregorianDate(2026, 12, 24),
        )
        for (date in cases) {
            val unixDays = GregorianCivilArithmetic.gregorianToUnixDays(date.year, date.month, date.day)
            assertEquals(date, GregorianCivilArithmetic.unixDaysToGregorian(unixDays))
        }
        assertEquals(0L, GregorianCivilArithmetic.gregorianToUnixDays(1970, 1, 1))
    }

    /** Day of week matches documented weekdays. */
    @Test
    fun `day of week matches documented weekdays`() {
        // 2024-10-03 was a Thursday (weekday index 4 with Sunday=0).
        val unixDays = GregorianCivilArithmetic.gregorianToUnixDays(2024, 10, 3)
        assertEquals(4, HebrewCalendar.dayOfWeek(unixDays))
        // Unix epoch itself was a Thursday.
        assertEquals(4, HebrewCalendar.dayOfWeek(0L))
    }
}
