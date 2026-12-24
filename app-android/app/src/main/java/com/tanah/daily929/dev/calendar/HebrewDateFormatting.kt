package com.tanah.daily929.dev.calendar

/**
 * The display formatting of Hebrew dates — the exact reference style of the
 * perek header's `HebDate`: gematria day, month name, gematria year without
 * its thousands digit, e.g. `כח שבט תשפו`. Inputs are the uniform month
 * numbering of [HebrewCalendar] — the numbering of the bundled
 * `tanah_perek_date` rows — so formatting never round-trips through a second
 * month scheme.
 */
object HebrewDateFormatting {

    private val fixedMonthNames = mapOf(
        HebrewCalendar.TISHREI to "תשרי",
        HebrewCalendar.CHESHVAN to "חשוון",
        HebrewCalendar.KISLEV to "כסלו",
        HebrewCalendar.TEVET to "טבת",
        HebrewCalendar.SHEVAT to "שבט",
        HebrewCalendar.NISAN to "ניסן",
        HebrewCalendar.IYAR to "אייר",
        HebrewCalendar.SIVAN to "סיון",
        HebrewCalendar.TAMMUZ to "תמוז",
        HebrewCalendar.AV to "אב",
        HebrewCalendar.ELUL to "אלול",
    )

    /** The month display name of a uniform month number, leap-aware exactly like the reference table. */
    fun monthName(month: Int, leapYear: Boolean): String = when (month) {
        HebrewCalendar.ADAR -> if (leapYear) "אדר ב" else "אדר"
        HebrewCalendar.ADAR_ONE -> if (leapYear) "אדר א" else ""
        HebrewCalendar.ADAR_TWO -> if (leapYear) "אדר ב" else ""
        else -> fixedMonthNames[month].orEmpty()
    }

    /** Formats `year/month/day` as `כח שבט תשפו`; empty month input degrades to the numeric form. */
    fun format(year: Int, month: Int, day: Int): String {
        val monthText = monthName(month, HebrewCalendar.isLeapYear(year))
        if (monthText.isEmpty()) {
            return numericForm(year, month, day)
        }
        val dayText = Gematria.toLetters(day)
        val yearText = Gematria.toLetters(year % 1000)
        return "$dayText $monthText $yearText"
    }

    /** Formats a YYYYMMDD-encoded date number exactly as `tanah_perek_date.hebdate` stores it. */
    fun formatDateNumber(dateNumber: Int): String {
        val date = HebrewCalendar.HebrewDate.fromDateNumber(dateNumber)
        val validMonth = date.month in HebrewCalendar.TISHREI..HebrewCalendar.ADAR_TWO
        val validDay = date.day in 1..MAX_ENCODED_DAY_OF_MONTH
        if (date.year <= 0 || !validMonth || !validDay) {
            return dateNumber.toString()
        }
        return format(date.year, date.month, date.day)
    }

    private fun numericForm(year: Int, month: Int, day: Int): String = "%04d%02d%02d".format(year, month, day)

    private const val MAX_ENCODED_DAY_OF_MONTH = 31
}
