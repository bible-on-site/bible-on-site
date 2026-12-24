package com.tanah.daily929.dev.calendar

import kotlin.math.floor

/**
 * Resolves the tzeit-aware Hebrew learning date: the daily-learning program
 * follows Jerusalem time, and once civil dusk passes the Hebrew date rolls to
 * the next day. All inputs are explicit unix-epoch milliseconds so resolution
 * is deterministic and host-testable; the platform clock enters at the edge.
 */
object LearningDateResolver {
    /** IANA timezone id whose rules (including Israel DST) the reference implementation uses. */
    const val JERUSALEM_TIMEZONE_ID = "Asia/Jerusalem"

    private const val MILLIS_PER_MINUTE = 60_000L
    private const val MILLIS_PER_DAY = 86_400_000L

    /**
     * Timezone offset edge in milliseconds east of UTC for a unix-epoch instant.
     * Implemented at runtime by `java.util.TimeZone` — present on the host JVM
     * and every Android API level — and trivially fakeable in tests.
     */
    fun interface TimezoneOffsetSource {
        /** Offset in milliseconds east of UTC for the zone at [utcMillis]. */
        fun offsetMillis(utcMillis: Long): Long
    }

    /**
     * The tzeit-aware Hebrew date for the learning program at [utcMillis]:
     * the Jerusalem-local date, advanced by one day once local time passes
     * that day's civil dusk.
     */
    fun learningHebrewDate(utcMillis: Long, timezone: TimezoneOffsetSource): HebrewCalendar.HebrewDate {
        val offsetMillis = timezone.offsetMillis(utcMillis)
        val localMillis = utcMillis + offsetMillis
        val localDayIndex = Math.floorDiv(localMillis, MILLIS_PER_DAY)
        val localMinuteOfDay = Math.floorMod(localMillis, MILLIS_PER_DAY).toDouble() / MILLIS_PER_MINUTE
        val tzeitMinutes = tzeitLocalMinutes(localDayIndex, offsetMillis)
        val effectiveDayIndex = if (localMinuteOfDay > tzeitMinutes) localDayIndex + 1 else localDayIndex
        return HebrewCalendar.unixDaysToHebrew(effectiveDayIndex)
    }

    /**
     * The first UTC instant after [utcMillis] whose learning Hebrew date differs:
     * one millisecond after that day's civil dusk in Jerusalem. Used by the home
     * edge to refresh a visible daily card exactly when its date rolls over.
     */
    fun nextLearningDateChangeUtcMillis(utcMillis: Long, timezone: TimezoneOffsetSource): Long {
        val offsetMillis = timezone.offsetMillis(utcMillis)
        val localDayIndex = Math.floorDiv(utcMillis + offsetMillis, MILLIS_PER_DAY)
        for (dayOffset in 0..1) {
            val boundaryDayIndex = localDayIndex + dayOffset
            val boundaryTzeitMillis = tzeitLocalMinutes(boundaryDayIndex, offsetMillis) * MILLIS_PER_MINUTE
            val boundaryLocalMillis = boundaryDayIndex * MILLIS_PER_DAY + floor(boundaryTzeitMillis).toLong() + 1
            val boundaryUtcMillis = boundaryLocalMillis - offsetMillis
            if (boundaryUtcMillis > utcMillis) {
                return boundaryUtcMillis
            }
        }
        return utcMillis + MILLIS_PER_DAY
    }

    private fun tzeitLocalMinutes(localDayIndex: Long, offsetMillis: Long): Double {
        val gregorian = GregorianCivilArithmetic.unixDaysToGregorian(localDayIndex)
        val dayOfYear = dayOfYear(gregorian)
        val tzeitUtcMinutes = TzeitCalculator.tzeitUtcMinutes(dayOfYear)
        return tzeitUtcMinutes + offsetMillis.toDouble() / MILLIS_PER_MINUTE
    }

    private fun dayOfYear(date: GregorianCivilArithmetic.GregorianDate): Int {
        val yearStart = GregorianCivilArithmetic.gregorianToUnixDays(date.year, 1, 1)
        val current = GregorianCivilArithmetic.gregorianToUnixDays(date.year, date.month, date.day)
        return (current - yearStart).toInt() + 1
    }
}
