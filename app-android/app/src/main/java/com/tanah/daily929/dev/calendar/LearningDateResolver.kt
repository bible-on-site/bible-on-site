package com.tanah.daily929.dev.calendar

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
        val gregorian = GregorianCivilArithmetic.unixDaysToGregorian(localDayIndex)
        val dayOfYear = dayOfYear(gregorian)
        val tzeitUtcMinutes = TzeitCalculator.tzeitUtcMinutes(dayOfYear)
        val tzeitLocalMinutes = tzeitUtcMinutes + offsetMillis.toDouble() / MILLIS_PER_MINUTE
        val effectiveDayIndex = if (localMinuteOfDay > tzeitLocalMinutes) localDayIndex + 1 else localDayIndex
        return HebrewCalendar.unixDaysToHebrew(effectiveDayIndex)
    }

    private fun dayOfYear(date: GregorianCivilArithmetic.GregorianDate): Int {
        val yearStart = GregorianCivilArithmetic.gregorianToUnixDays(date.year, 1, 1)
        val current = GregorianCivilArithmetic.gregorianToUnixDays(date.year, date.month, date.day)
        return (current - yearStart).toInt() + 1
    }
}
