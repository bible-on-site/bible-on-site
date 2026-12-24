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

    /** The month display name of a uniform month number, leap-aware exactly like the reference table. */
    fun monthName(month: Int, leapYear: Boolean): String = when (month) {
        HebrewCalendar.TISHREI -> "תשרי"
        HebrewCalendar.CHESHVAN -> "חשוון"
        HebrewCalendar.KISLEV -> "כסלו"
        HebrewCalendar.TEVET -> "טבת"
        HebrewCalendar.SHEVAT -> "שבט"
        6 -> if (leapYear) "אדר ב" else "אדר"
        7 -> "ניסן"
        8 -> "אייר"
        9 -> "סיון"
        10 -> "תמוז"
        11 -> "אב"
        12 -> "אלול"
        13 -> if (leapYear) "אדר א" else ""
        14 -> if (leapYear) "אדר ב" else ""
        else -> ""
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
        val year = dateNumber / 10000
        val month = (dateNumber / 100) % 100
        val day = dateNumber % 100
        if (year <= 0 || month !in 1..14 || day !in 1..31) {
            return dateNumber.toString()
        }
        return format(year, month, day)
    }

    private fun numericForm(year: Int, month: Int, day: Int): String = "%04d%02d%02d".format(year, month, day)
}
