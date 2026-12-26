package com.tanah.daily929.dev.calendar

/**
 * Proleptic Gregorian civil arithmetic in Hinnant's days-from-civil
 * formulation — dependency-free exact conversions between unix-epoch day
 * counts and Gregorian dates. Split from the Hebrew calendar object so each
 * conversion family stays small and single-purpose; the Hebrew conversions
 * anchor through these utilities without sharing their machinery.
 */
object GregorianCivilArithmetic {
    private const val DAYS_400_YEAR_CYCLE = 146097L
    private const val DAYS_100_YEAR_CYCLE = 36524L
    private const val DAYS_4_YEAR_CYCLE = 1461L
    private const val CIVIL_EPOCH_SHIFT = 719468L
    private const val DAY_MONTH_TABLE_SCALE = 153L
    private const val DAY_MONTH_TABLE_OFFSET = 2L
    private const val DAY_MONTH_TABLE_DIVISOR = 5L
    private const val MONTH_SHIFT = 3L
    private const val MONTHS_IN_YEAR = 12
    private const val LEAP_FREQUENCY = 4L
    private const val CENTURY = 100L
    private const val LEAP_CENTURY = 400L
    private const val YEAR_DAYS_COMMON = 365L
    private const val MONTH_PRIME_BOUNDARY = 10
    private const val MARCH_BOUNDARY = 2
    private const val YEAR_SHIFT_UNSHIFT = 9L

    /** A proleptic Gregorian calendar date. */
    data class GregorianDate(
        /** Proleptic Gregorian year. */
        val year: Int,
        /** Month 1-12. */
        val month: Int,
        /** Day of month, 1-based. */
        val day: Int,
    )

    /** Converts a unix-epoch day count to a proleptic Gregorian date. */
    fun unixDaysToGregorian(unixDays: Long): GregorianDate {
        val shifted = unixDays + CIVIL_EPOCH_SHIFT
        val era = Math.floorDiv(shifted, DAYS_400_YEAR_CYCLE)
        val dayOfEra = shifted - era * DAYS_400_YEAR_CYCLE
        val yearOfEra = (dayOfEra - dayOfEra / (DAYS_4_YEAR_CYCLE - 1) +
            dayOfEra / DAYS_100_YEAR_CYCLE - dayOfEra / (DAYS_400_YEAR_CYCLE - 1)) / YEAR_DAYS_COMMON
        val yearPrime = yearOfEra + era * LEAP_CENTURY
        val dayOfYear = dayOfEra - (YEAR_DAYS_COMMON * yearOfEra + yearOfEra / LEAP_FREQUENCY -
            yearOfEra / CENTURY)
        val monthPrime = (DAY_MONTH_TABLE_DIVISOR * dayOfYear + DAY_MONTH_TABLE_OFFSET) / DAY_MONTH_TABLE_SCALE
        val day = (dayOfYear - (DAY_MONTH_TABLE_SCALE * monthPrime + DAY_MONTH_TABLE_OFFSET) /
            DAY_MONTH_TABLE_DIVISOR + 1).toInt()
        val month = (monthPrime + if (monthPrime < MONTH_PRIME_BOUNDARY) MONTH_SHIFT else -YEAR_SHIFT_UNSHIFT).toInt()
        val fullYear = (yearPrime + if (month <= MARCH_BOUNDARY) 1 else 0).toInt()
        return GregorianDate(fullYear, month, day)
    }

    /** Converts a proleptic Gregorian date to its unix-epoch day count. */
    fun gregorianToUnixDays(year: Int, month: Int, day: Int): Long {
        val adjustedYear = if (month <= MARCH_BOUNDARY) year - 1 else year
        val era = Math.floorDiv(adjustedYear.toLong(), LEAP_CENTURY)
        val yearOfEra = adjustedYear - era * LEAP_CENTURY
        val shiftedMonth = if (month > MARCH_BOUNDARY) month - MONTH_SHIFT else month + MONTHS_IN_YEAR - MONTH_SHIFT
        val dayOfYear = (DAY_MONTH_TABLE_SCALE * shiftedMonth + DAY_MONTH_TABLE_OFFSET) /
            DAY_MONTH_TABLE_DIVISOR + day - 1
        val dayOfEra = yearOfEra * YEAR_DAYS_COMMON + yearOfEra / LEAP_FREQUENCY -
            yearOfEra / CENTURY + dayOfYear
        return era * DAYS_400_YEAR_CYCLE + dayOfEra - CIVIL_EPOCH_SHIFT
    }
}
