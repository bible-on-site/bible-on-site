package com.tanah.daily929.dev.calendar

private const val METONIC_CYCLE_YEARS = 19L
private const val MONTHS_PER_METONIC_CYCLE = 235L
private const val MOLAD_MONTH_OFFSET = 234L
private const val HALAKIM_PER_HOUR = 1080L
private const val HOURS_PER_DAY = 24L
private const val HALAKIM_PER_DAY = HOURS_PER_DAY * HALAKIM_PER_HOUR
private const val MOLAD_EPOCH_REMAINDER = 12084L
private const val MOLAD_MONTH_REMAINDER = 13753L
private const val SYNODIC_MONTH_WHOLE_DAYS = 29L
private const val WEEK_DAYS = 7L
private const val POSTPONEMENT_THREE = 3L
private const val IMPOSSIBLE_LONG_NON_LEAP = 356L
private const val IMPOSSIBLE_SHORT_LEAP = 382L
private const val GATRAD_PUSH = 2L
private const val BETUTKAFOT_PUSH = 1L
private const val NO_PUSH = 0L

/**
 * Deterministic Hebrew-calendar arithmetic over the project's uniform month
 * numbering: 1=Tishrei..5=Shevat, 6=Adar (non-leap), 7=Nisan..12=Elul, and
 * 13=Adar I / 14=Adar II in leap years. This is the numbering of the bundled
 * `tanah_perek_date` schedule rows (YYYYMMDD), so schedule resolution never
 * round-trips through a second month scheme.
 *
 * The conversion core is integer molad arithmetic with the Rosh Hashanah
 * postponements — no platform calendar dependency, valid on every API level,
 * and pinned in host tests against documented historical dates. The Gregorian
 * anchor is self-deriving: the only external fact is the unix-epoch day of
 * 1 Tishrei 5785 (2024-10-03), and the epoch offset is computed from the
 * molad arithmetic itself.
 */
object HebrewCalendar {
    /** Weekday index of Sunday in the day-of-week numbering used throughout the shell. */
    const val SUNDAY = 0

    /** Uniform month number of Tishrei — the first month of the Hebrew year. */
    const val TISHREI = 1

    /** Uniform month number of Cheshvan. */
    const val CHESHVAN = 2

    /** Uniform month number of Kislev. */
    const val KISLEV = 3

    /** Uniform month number of Tevet. */
    const val TEVET = 4

    /** Uniform month number of Shevat. */
    const val SHEVAT = 5

    /** Uniform month number of Adar in a non-leap year. */
    const val ADAR = 6

    /** Uniform month number of Nisan. */
    const val NISAN = 7

    /** Uniform month number of Iyar. */
    const val IYAR = 8

    /** Uniform month number of Sivan. */
    const val SIVAN = 9

    /** Uniform month number of Tammuz. */
    const val TAMMUZ = 10

    /** Uniform month number of Av. */
    const val AV = 11

    /** Uniform month number of Elul — the last month of the Hebrew year. */
    const val ELUL = 12

    /** Uniform month number of Adar I in a leap year. */
    const val ADAR_ONE = 13

    /** Uniform month number of Adar II in a leap year. */
    const val ADAR_TWO = 14

    private const val LEAP_STEP = 7L
    private const val LONG_YEAR_WEEK_REMAINDER = 5L
    private const val SHORT_YEAR_WEEK_REMAINDER = 3L
    private const val YEAR_DAYS_MODULO = 10L
    private const val YEAR_DAYS_COMMON = 365L
    private const val DAYS_IN_WEEK = 7L
    private const val UNIX_EPOCH_DAY_OF_WEEK = 4L
    private const val SHORT_MONTH_DAYS = 29
    private const val LONG_MONTH_DAYS = 30
    private const val MISSING_MONTH_DAYS = 0
    private const val DATE_NUMBER_YEAR_FACTOR = 10000
    private const val DATE_NUMBER_MONTH_FACTOR = 100

    /** Unix-epoch day count of 2024-10-03, the Gregorian date of 1 Tishrei 5785. */
    private const val UNIX_DAY_ROSH_HASHANA_5785 = 19999L

    private const val ANCHOR_HEBREW_YEAR = 5785

    /** Unix-epoch day count of 1 Tishrei year 1, derived from the molad arithmetic at the anchor. */
    private val hebrewEpochUnixOffset: Long =
        UNIX_DAY_ROSH_HASHANA_5785 - MoladArithmetic.newYearElapsedDays(ANCHOR_HEBREW_YEAR)

    /** Whether [year] is a Hebrew leap year carrying Adar I and Adar II. */
    fun isLeapYear(year: Int): Boolean =
        (LEAP_STEP * year + 1) % METONIC_CYCLE_YEARS < LEAP_STEP

    /** Uniform month numbers of [year] in chronological order. */
    fun monthOrder(year: Int): IntArray =
        if (isLeapYear(year)) {
            intArrayOf(
                TISHREI, CHESHVAN, KISLEV, TEVET, SHEVAT, ADAR_ONE, ADAR_TWO,
                NISAN, IYAR, SIVAN, TAMMUZ, AV, ELUL,
            )
        } else {
            intArrayOf(
                TISHREI, CHESHVAN, KISLEV, TEVET, SHEVAT, ADAR,
                NISAN, IYAR, SIVAN, TAMMUZ, AV, ELUL,
            )
        }

    /** Number of days in a uniform-numbered [month] of [year], or 0 for a month the year lacks. */
    fun daysInMonth(year: Int, month: Int): Int = when (month) {
        TISHREI, SHEVAT, NISAN, SIVAN, AV -> LONG_MONTH_DAYS
        TEVET, IYAR, TAMMUZ, ELUL -> SHORT_MONTH_DAYS
        CHESHVAN -> if (isLongCheshvan(year)) LONG_MONTH_DAYS else SHORT_MONTH_DAYS
        KISLEV -> if (isShortKislev(year)) SHORT_MONTH_DAYS else LONG_MONTH_DAYS
        ADAR -> if (isLeapYear(year)) MISSING_MONTH_DAYS else SHORT_MONTH_DAYS
        ADAR_ONE -> if (isLeapYear(year)) LONG_MONTH_DAYS else MISSING_MONTH_DAYS
        ADAR_TWO -> if (isLeapYear(year)) SHORT_MONTH_DAYS else MISSING_MONTH_DAYS
        else -> MISSING_MONTH_DAYS
    }

    /**
     * Converts a uniform-numbered Hebrew date to its unix-epoch day count.
     * Returns `null` when the month/day combination does not exist in [year]
     * (for example Adar I in a non-leap year or day 30 of a deficient Kislev).
     */
    fun hebrewToUnixDays(year: Int, month: Int, day: Int): Long? {
        if (day < 1 || day > daysInMonth(year, month)) {
            return null
        }
        val leadingDays = monthOrder(year)
            .takeWhile { it != month }
            .sumOf { daysInMonth(year, it) }
        return hebrewEpochUnixOffset + MoladArithmetic.newYearElapsedDays(year) + leadingDays + day - 1
    }

    /**
     * Converts a unix-epoch day count back to a uniform-numbered Hebrew date.
     * The year estimate lands within one year of truth; the walk corrects it.
     */
    fun unixDaysToHebrew(unixDays: Long): HebrewDate {
        val elapsed = unixDays - hebrewEpochUnixOffset
        var year = (elapsed / YEAR_DAYS_COMMON).toInt()
        while (MoladArithmetic.newYearElapsedDays(year + 1) <= elapsed) {
            year++
        }
        while (MoladArithmetic.newYearElapsedDays(year) > elapsed) {
            year--
        }
        var dayInYear = elapsed - MoladArithmetic.newYearElapsedDays(year)
        var resolved = HebrewDate(year, ELUL, daysInMonth(year, ELUL))
        for (month in monthOrder(year)) {
            val length = daysInMonth(year, month).toLong()
            if (dayInYear < length) {
                resolved = HebrewDate(year, month, (dayInYear + 1).toInt())
                break
            }
            dayInYear -= length
        }
        return resolved
    }

    /** Day of week of a unix-epoch day count: 0=Sunday..6=Saturday. Unix day 0 was a Thursday. */
    fun dayOfWeek(unixDays: Long): Int =
        Math.floorMod(unixDays + UNIX_EPOCH_DAY_OF_WEEK, DAYS_IN_WEEK).toInt()

    private fun isLongCheshvan(year: Int): Boolean =
        MoladArithmetic.daysInHebrewYear(year) % YEAR_DAYS_MODULO == LONG_YEAR_WEEK_REMAINDER

    private fun isShortKislev(year: Int): Boolean =
        MoladArithmetic.daysInHebrewYear(year) % YEAR_DAYS_MODULO == SHORT_YEAR_WEEK_REMAINDER

    /** A Hebrew date in the project's uniform month numbering. */
    data class HebrewDate(
        /** Hebrew year (Anno Mundi). */
        val year: Int,
        /** Uniform month: 1=Tishrei..5=Shevat, 6=Adar, 7=Nisan..12=Elul, 13/14=Adar I/II. */
        val month: Int,
        /** Day of month, 1-based. */
        val day: Int,
    ) {
        /** Numeric YYYYMMDD encoding exactly as stored in `tanah_perek_date.date`. */
        fun toDateNumber(): Int = year * DATE_NUMBER_YEAR_FACTOR + month * DATE_NUMBER_MONTH_FACTOR + day

        /** Decoders for the numeric date encoding. */
        companion object {
            /** Decodes a uniform-numbered YYYYMMDD date number into its components. */
            fun fromDateNumber(dateNumber: Int): HebrewDate = HebrewDate(
                year = dateNumber / DATE_NUMBER_YEAR_FACTOR,
                month = (dateNumber / DATE_NUMBER_MONTH_FACTOR) % DATE_NUMBER_MONTH_FACTOR,
                day = dateNumber % DATE_NUMBER_MONTH_FACTOR,
            )
        }
    }
}

/**
 * The molad arithmetic kernel of the Hebrew calendar: mean-lunation month
 * counts with the Rosh Hashanah postponements, kept apart from the
 * conversion API so each stays single-purpose. Pure integer arithmetic —
 * no platform or timezone dependency.
 */
private object MoladArithmetic {

    /** Days from the molad epoch to Rosh Hashanah of [year] before year-length corrections. */
    fun calendarElapsedDays(year: Int): Long {
        val months = Math.floorDiv(MONTHS_PER_METONIC_CYCLE * year - MOLAD_MONTH_OFFSET, METONIC_CYCLE_YEARS)
        val parts = MOLAD_EPOCH_REMAINDER + MOLAD_MONTH_REMAINDER * months
        var day = months * SYNODIC_MONTH_WHOLE_DAYS + parts / HALAKIM_PER_DAY
        if (POSTPONEMENT_THREE * (day + 1) % WEEK_DAYS < POSTPONEMENT_THREE) {
            day++
        }
        return day
    }

    /** The gatrad/betutkafot correction pushing Rosh Hashanah off impossible year lengths. */
    fun yearLengthCorrection(year: Int): Long {
        val previous = calendarElapsedDays(year - 1)
        val current = calendarElapsedDays(year)
        val next = calendarElapsedDays(year + 1)
        return when {
            next - current == IMPOSSIBLE_LONG_NON_LEAP -> GATRAD_PUSH
            current - previous == IMPOSSIBLE_SHORT_LEAP -> BETUTKAFOT_PUSH
            else -> NO_PUSH
        }
    }

    /** Days from the molad epoch to the observed Rosh Hashanah of [year]. */
    fun newYearElapsedDays(year: Int): Long =
        calendarElapsedDays(year) + yearLengthCorrection(year)

    /** Length of the Hebrew [year] in days. */
    fun daysInHebrewYear(year: Int): Long =
        newYearElapsedDays(year + 1) - newYearElapsedDays(year)
}
