package com.tanah.daily929.dev.calendar.learning

import com.tanah.daily929.dev.calendar.Gematria
import com.tanah.daily929.dev.calendar.HebrewDateFormatting
import com.tanah.daily929.dev.catalog.LearningDayStatus
import com.tanah.daily929.dev.catalog.PerekCatalog

private const val WEEK_LENGTH = 7
private const val FRIDAY = 5
private const val SATURDAY = 6
private const val MERGED_SPAN = 2
private const val YEARS_PER_MILLENNIUM = 1000
private const val ESTIMATED_SUFFIX = " (משוער)"

private val WEEKDAY_NAMES =
    listOf("יום ראשון", "יום שני", "יום שלישי", "יום רביעי", "יום חמישי", "יום שישי", "שבת")

/** One rendered day, or a merged Friday and Shabbat review block. */
data class CalendarCell(
    /** Hebrew day of the month opened by this cell. */
    val dayOfMonth: Int,
    /** Hebrew day numeral. */
    val dayText: String,
    /** Shabbat's numeral in a merged block, empty otherwise. */
    val mergedDayText: String,
    /** Perek source or reviewed range, empty on unscheduled days. */
    val source: String,
    /** The perek opened on tap, null when the day is not tappable. */
    val perekId: Int?,
    /** Whether the day reviews earlier perakim. */
    val isReview: Boolean,
    /** Whether the block contains today. */
    val isToday: Boolean,
    /** Whether the date belongs to a projected cycle. */
    val isEstimated: Boolean,
    /** Whether the day is outside the cycle shown by the full-cycle view. */
    val isDimmed: Boolean,
    /** Spoken description. */
    val description: String,
) {
    /** Grid columns covered. */
    val span: Int get() = if (mergedDayText.isEmpty()) 1 else MERGED_SPAN
}

/** Display label of a cycle, for example `מחזור ה'`. */
fun cycleName(cycle: StudyCycle): String {
    val letters = Gematria.toLetters(cycle.number)
    val numeral = if (letters.length == 1) "$letters'" else "${letters.dropLast(1)}\"${letters.last()}"
    return "מחזור $numeral" + if (cycle.projected) ESTIMATED_SUFFIX else ""
}

/** Cycle name with its Hebrew date range. */
fun cycleLabel(cycle: StudyCycle): String = "${cycleName(cycle)}: " +
    "${HebrewDateFormatting.formatDateNumber(cycle.startDate)} - " +
    HebrewDateFormatting.formatDateNumber(cycle.endDate)

/** Display label of a Hebrew year, for example `ה'תשפו`. */
fun yearLabel(year: Int): String = "ה'${Gematria.toLetters(year % YEARS_PER_MILLENNIUM)}"

/** Compact source of several perakim: consecutive perakim of one sefer collapse into a range. */
fun PerekCatalog.rangeSource(perekIds: List<Int>): String {
    val runs = mutableListOf<MutableList<Int>>()
    perekIds.forEach { id ->
        val run = runs.lastOrNull()
        if (run != null && run.last() + 1 == id) run.add(id) else runs.add(mutableListOf(id))
    }
    return runs.map { runSource(it.first(), it.last()) }
        .filter { it.isNotEmpty() }
        .mapIndexed { index, label -> if (index == 0) label else "ו$label" }
        .joinToString(" ")
}

private fun PerekCatalog.runSource(firstId: Int, lastId: Int): String {
    val first = getPerek(firstId)
    val last = getPerek(lastId)
    val firstSource = perekSource(firstId).orEmpty()
    return when {
        first == null || last == null || firstId == lastId -> firstSource
        first.seferId == last.seferId && first.additional == last.additional ->
            "$firstSource-${Gematria.toLetters(last.perekNumber)}"
        else -> "$firstSource - ${perekSource(lastId).orEmpty()}"
    }
}

/**
 * Week rows of one month, each covering seven columns; null is a blank column.
 * [shownCycle] dims the days of every other cycle.
 */
fun calendarWeeks(
    days: List<CalendarDay?>,
    catalog: PerekCatalog,
    today: Int,
    shownCycle: Int? = null,
): List<List<CalendarCell?>> = days.chunked(WEEK_LENGTH).map { week ->
    val cells = mutableListOf<CalendarCell?>()
    var index = 0
    while (index < week.size) {
        val day = week[index]
        val next = week.getOrNull(index + 1)
        val shabbat = next?.takeIf { day != null && isReviewWeekend(day, it) }
        cells.add(day?.let { calendarCell(it, shabbat, catalog, today, shownCycle) })
        index += if (shabbat == null) 1 else MERGED_SPAN
    }
    repeat(WEEK_LENGTH - week.size) { cells.add(null) }
    cells
}

private fun isReviewWeekend(friday: CalendarDay, shabbat: CalendarDay): Boolean =
    friday.dayOfWeek == FRIDAY && shabbat.dayOfWeek == SATURDAY &&
        friday.status == LearningDayStatus.REVIEW && shabbat.status == LearningDayStatus.REVIEW &&
        friday.cycle == shabbat.cycle && friday.reviewPerekIds == shabbat.reviewPerekIds

private fun calendarCell(
    day: CalendarDay,
    shabbat: CalendarDay?,
    catalog: PerekCatalog,
    today: Int,
    shownCycle: Int?,
): CalendarCell {
    val isReview = day.status == LearningDayStatus.REVIEW
    val source = when {
        isReview -> catalog.rangeSource(day.reviewPerekIds)
        else -> day.perekId?.let(catalog::perekSource).orEmpty()
    }
    val estimated = day.projected || shabbat?.projected == true
    return CalendarCell(
        dayOfMonth = day.dayOfMonth,
        dayText = Gematria.toLetters(day.dayOfMonth),
        mergedDayText = shabbat?.let { Gematria.toLetters(it.dayOfMonth) }.orEmpty(),
        source = source,
        perekId = day.perekId,
        isReview = isReview,
        isToday = day.dateNumber == today || shabbat?.dateNumber == today,
        isEstimated = estimated,
        isDimmed = shownCycle != null && day.cycle != shownCycle && (shabbat == null || shabbat.cycle != shownCycle),
        description = describe(day, shabbat, source) + if (estimated) ESTIMATED_SUFFIX else "",
    )
}

private fun describe(day: CalendarDay, shabbat: CalendarDay?, source: String): String {
    val spoken = { date: CalendarDay -> HebrewDateFormatting.formatDateNumber(date.dateNumber) }
    val date = "${WEEKDAY_NAMES[day.dayOfWeek]}, ${spoken(day)}" +
        shabbat?.let { " - ${WEEKDAY_NAMES[it.dayOfWeek]} ${spoken(it)}" }.orEmpty()
    return when {
        day.perekId == null -> "$date - לא משובץ"
        day.status == LearningDayStatus.REVIEW -> "$date - חזרה: $source"
        else -> "$date - $source"
    }
}
