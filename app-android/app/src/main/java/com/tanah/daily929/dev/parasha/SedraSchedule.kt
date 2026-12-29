package com.tanah.daily929.dev.parasha

import com.tanah.daily929.dev.calendar.HebrewCalendar

private const val DAYS_IN_WEEK = 7
private const val SATURDAY = 6
private const val TISHREI = 1
private const val CHESHVAN = 2
private const val KISLEV = 3
private const val NISAN = 7
private const val SIVAN = 9
private const val YEAR_CACHE_LIMIT = 8
private const val DATE_YEAR_FACTOR = 10000

private const val VAYAKHEL = 21
private const val TAZRIA = 26
private const val ACHREI = 28
private const val BEHAR = 31
private const val CHUKAT = 38
private const val MATOT = 41
private const val NITZAVIM = 50
private const val VAYEILECH = 51
private const val HAAZINU = 52
private const val VEZOT_HABERAKHAH = 53

private const val ROSH_HASHANA_FIRST_DAY = 1
private const val ROSH_HASHANA_LAST_DAY = 2
private const val YOM_KIPPUR_DAY = 10
private const val SUKKOT_FIRST_DAY = 15
private const val SUKKOT_WEEK_LAST_DAY = 20
private const val HOSHANA_RABBA_DAY = 21
private const val SHEMINI_ATZERET_DAY = 22
private const val DIASPORA_SIMCHAT_TORAH_DAY = 23
private const val PESACH_FIRST_DAY = 15
private const val PESACH_WEEK_LAST_DAY = 20
private const val SEVENTH_PESACH_DAY = 21
private const val DIASPORA_LAST_PESACH_DAY = 22
private const val SHAVUOT_DAY = 6
private const val DIASPORA_SHAVUOT_SECOND_DAY = 7
private const val FULL_MONTH_DAYS = 30
private const val DEFICIENT_MONTH_DAYS = 29

/** One Shabbat slot of the annual פרשת השבוע schedule. */
data class SedraReading(
    /** Numeric Hebrew date (YYYYMMDD) of the Shabbat slot. */
    val shabbatDate: Int,
    /** 0-based canonical parasha indexes; adjacent indexes represent a joined week. */
    val parashaIndexes: List<Int>,
    /** The displacing festival when this Shabbat carries no ordinary weekly parasha. */
    val holidayName: String?,
) {
    /** Whether this slot carries an ordinary weekly reading. */
    val hasParasha: Boolean get() = parashaIndexes.isNotEmpty()
}

private class SedraYearSchedule(
    val slots: List<SedraReading>,
) {
    val byShabbatDate: Map<Int, SedraReading> = slots.associateBy { it.shabbatDate }
}

/** One inclusive festival date window; [israelOnly] distinguishes Israel and Diaspora calendar lengths. */
private data class FestivalWindow(
    val month: Int,
    val firstDay: Int,
    val lastDay: Int,
    val title: String,
    val israelOnly: Boolean? = null,
) {
    fun matches(month: Int, day: Int, israel: Boolean): Boolean =
        this.month == month && day in firstDay..lastDay && (israelOnly == null || israelOnly == israel)
}

private fun festivalDay(month: Int, day: Int, title: String, israelOnly: Boolean? = null) =
    FestivalWindow(month, day, day, title, israelOnly)

/**
 * פרשת השבוע year assembly: keviyah-sensitive joined weeks, festival
 * displacement, weekday rollover, and Israel/Diaspora divergence. This is a
 * direct Kotlin port of the MAUI schedule contract and is pinned by the
 * shared 41-year hebcal fixture.
 */
internal object SedraSchedule {
    private val joinsByKeviyah: Map<String, IntArray> = mapOf(
        "0-1-0" to intArrayOf(VAYAKHEL, TAZRIA, ACHREI, BEHAR, MATOT, NITZAVIM),
        "0-1-2-0" to intArrayOf(VAYAKHEL, TAZRIA, ACHREI, BEHAR, CHUKAT, MATOT, NITZAVIM),
        "0-1-2-1" to intArrayOf(VAYAKHEL, TAZRIA, ACHREI, BEHAR, MATOT, NITZAVIM),
        "0-2-1-0" to intArrayOf(VAYAKHEL, TAZRIA, ACHREI, BEHAR, CHUKAT, MATOT, NITZAVIM),
        "0-2-1-1" to intArrayOf(VAYAKHEL, TAZRIA, ACHREI, BEHAR, MATOT, NITZAVIM),
        "0-4-1-0" to intArrayOf(VAYAKHEL, TAZRIA, ACHREI, BEHAR, MATOT),
        "0-4-1-1" to intArrayOf(VAYAKHEL, TAZRIA, ACHREI, MATOT),
        "0-4-2" to intArrayOf(TAZRIA, ACHREI, BEHAR, MATOT),
        "0-6-0" to intArrayOf(VAYAKHEL, TAZRIA, ACHREI, BEHAR, MATOT),
        "0-6-2" to intArrayOf(VAYAKHEL, TAZRIA, ACHREI, BEHAR, MATOT, NITZAVIM),
        "1-1-0-0" to intArrayOf(CHUKAT, MATOT, NITZAVIM),
        "1-1-0-1" to intArrayOf(MATOT, NITZAVIM),
        "1-1-2-0" to intArrayOf(MATOT),
        "1-1-2-1" to intArrayOf(),
        "1-2-1-0" to intArrayOf(MATOT),
        "1-2-1-1" to intArrayOf(),
        "1-4-0" to intArrayOf(),
        "1-4-2" to intArrayOf(NITZAVIM),
        "1-6-0" to intArrayOf(MATOT, NITZAVIM),
        "1-6-2-0" to intArrayOf(CHUKAT, MATOT, NITZAVIM),
        "1-6-2-1" to intArrayOf(MATOT, NITZAVIM),
    )

    private val yearCache = object : LinkedHashMap<Pair<Int, Boolean>, SedraYearSchedule>(16, 0.75f, true) {
        override fun removeEldestEntry(
            eldest: MutableMap.MutableEntry<Pair<Int, Boolean>, SedraYearSchedule>?,
        ): Boolean = size > YEAR_CACHE_LIMIT
    }

    /** Resolves the reading of the Shabbat ending the week containing [hebrewDateNumber]. */
    fun weeklyReading(hebrewDateNumber: Int, israel: Boolean = true): SedraReading =
        readingOfShabbat(SedraDateArithmetic.upcomingShabbat(hebrewDateNumber), israel)

    /** Walks forward until the next Shabbat carrying an ordinary weekly reading. */
    fun nextRegularReading(hebrewDateNumber: Int, israel: Boolean = true): SedraReading {
        var shabbat = SedraDateArithmetic.upcomingShabbat(hebrewDateNumber)
        while (true) {
            val reading = readingOfShabbat(shabbat, israel)
            if (reading.hasParasha) return reading
            shabbat = SedraDateArithmetic.addDays(shabbat, DAYS_IN_WEEK)
        }
    }

    private val festivalWindows = listOf(
        FestivalWindow(TISHREI, ROSH_HASHANA_FIRST_DAY, ROSH_HASHANA_LAST_DAY, "ראש השנה"),
        festivalDay(TISHREI, YOM_KIPPUR_DAY, "יום כיפור"),
        FestivalWindow(TISHREI, SUKKOT_FIRST_DAY, SUKKOT_WEEK_LAST_DAY, "סוכות"),
        festivalDay(TISHREI, HOSHANA_RABBA_DAY, "הושענא רבה"),
        festivalDay(TISHREI, SHEMINI_ATZERET_DAY, "שמחת תורה", israelOnly = true),
        festivalDay(TISHREI, SHEMINI_ATZERET_DAY, "שמיני עצרת", israelOnly = false),
        festivalDay(TISHREI, DIASPORA_SIMCHAT_TORAH_DAY, "שמחת תורה", israelOnly = false),
        FestivalWindow(NISAN, PESACH_FIRST_DAY, PESACH_WEEK_LAST_DAY, "פסח"),
        festivalDay(NISAN, SEVENTH_PESACH_DAY, "שביעי של פסח"),
        festivalDay(NISAN, DIASPORA_LAST_PESACH_DAY, "אחרון של פסח", israelOnly = false),
        festivalDay(SIVAN, SHAVUOT_DAY, "שבועות"),
        festivalDay(SIVAN, DIASPORA_SHAVUOT_SECOND_DAY, "שבועות", israelOnly = false),
    )

    /** Festival name at a uniform-numbered Hebrew month/day, or null on a non-festival date. */
    fun festivalName(month: Int, day: Int, israel: Boolean): String? =
        festivalWindows.firstOrNull { it.matches(month, day, israel) }?.title

    /** Builds every Shabbat slot from the first on/after Rosh Hashana through the last of [year]. */
    internal fun buildYear(year: Int, israel: Boolean): List<SedraReading> {
        val joins = joinedParashot(year, israel)
        val roshHashana = SedraDateArithmetic.unixDaysOf(year, TISHREI, ROSH_HASHANA_FIRST_DAY)
        val nextRoshHashana = SedraDateArithmetic.unixDaysOf(year + 1, TISHREI, ROSH_HASHANA_FIRST_DAY)
        val roshHashanaDay = HebrewCalendar.dayOfWeek(roshHashana)
        var next = if (roshHashanaDay == 1 || roshHashanaDay == 2) VAYEILECH else HAAZINU
        val tishreiTailCutoff = if (israel) 22 else 23
        val firstShabbat = roshHashana + (SATURDAY - roshHashanaDay + DAYS_IN_WEEK) % DAYS_IN_WEEK

        val slots = mutableListOf<SedraReading>()
        var shabbat = firstShabbat
        while (shabbat < nextRoshHashana) {
            val date = HebrewCalendar.unixDaysToHebrew(shabbat)
            val holiday = festivalName(date.month, date.day, israel)
            if (holiday != null) {
                slots += SedraReading(date.toDateNumber(), emptyList(), holiday)
            } else if (date.month == TISHREI && date.day <= tishreiTailCutoff && next < VEZOT_HABERAKHAH) {
                slots += SedraReading(date.toDateNumber(), listOf(next), null)
                next++
            } else {
                if (next >= VEZOT_HABERAKHAH) {
                    ensureCycleEndsInTishrei(date.month, date.toDateNumber(), year)
                    next = 0
                }
                if (next in joins) {
                    slots += SedraReading(date.toDateNumber(), listOf(next, next + 1), null)
                    next += 2
                } else {
                    slots += SedraReading(date.toDateNumber(), listOf(next), null)
                    next++
                }
            }
            shabbat += DAYS_IN_WEEK
        }
        return slots
    }

    private fun readingOfShabbat(shabbatDate: Int, israel: Boolean): SedraReading {
        val year = shabbatDate / DATE_YEAR_FACTOR
        val schedule = synchronized(yearCache) {
            yearCache.getOrPut(year to israel) { SedraYearSchedule(buildYear(year, israel)) }
        }
        return checkNotNull(schedule.byShabbatDate[shabbatDate]) { "No sedra slot for Shabbat $shabbatDate" }
    }

    private fun joinedParashot(year: Int, israel: Boolean): Set<Int> {
        val leap = if (HebrewCalendar.isLeapYear(year)) 1 else 0
        val roshHashanaDay = HebrewCalendar.dayOfWeek(
            SedraDateArithmetic.unixDaysOf(year, TISHREI, ROSH_HASHANA_FIRST_DAY),
        )
        val yearType = when (HebrewCalendar.daysInMonth(year, CHESHVAN) to HebrewCalendar.daysInMonth(year, KISLEV)) {
            FULL_MONTH_DAYS to FULL_MONTH_DAYS -> 2
            DEFICIENT_MONTH_DAYS to DEFICIENT_MONTH_DAYS -> 0
            else -> 1
        }
        val baseKey = "$leap-$roshHashanaDay-$yearType"
        val joins = joinsByKeviyah["$baseKey-${if (israel) 1 else 0}"]
            ?: checkNotNull(joinsByKeviyah[baseKey]) { "No sedra join table for year $year" }
        return joins.toSet()
    }

    private fun ensureCycleEndsInTishrei(month: Int, dateNumber: Int, year: Int) {
        check(month == TISHREI) { "Sedra cycle overran in year $year at $dateNumber" }
    }
}

/** Small Hebrew-date conversions shared by the Sedra schedule's week scans. */
private object SedraDateArithmetic {
    fun upcomingShabbat(dateNumber: Int): Int {
        val unix = unixDays(dateNumber)
        val daysUntilShabbat = (SATURDAY - HebrewCalendar.dayOfWeek(unix) + DAYS_IN_WEEK) % DAYS_IN_WEEK
        return dateNumberOf(unix + daysUntilShabbat)
    }

    fun addDays(dateNumber: Int, days: Int): Int = dateNumberOf(unixDays(dateNumber) + days)

    fun unixDaysOf(year: Int, month: Int, day: Int): Long =
        requireNotNull(HebrewCalendar.hebrewToUnixDays(year, month, day))

    private fun unixDays(dateNumber: Int): Long {
        val date = HebrewCalendar.HebrewDate.fromDateNumber(dateNumber)
        return unixDaysOf(date.year, date.month, date.day)
    }

    private fun dateNumberOf(unixDays: Long): Int = HebrewCalendar.unixDaysToHebrew(unixDays).toDateNumber()
}
