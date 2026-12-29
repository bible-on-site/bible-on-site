package com.tanah.daily929.dev.parasha

import com.tanah.daily929.dev.calendar.HebrewDateFormatting

/** The reader target produced by the פרשת השבוע action. */
data class WeeklyParashaTarget(
    /** First reading unit of the week; joined pairs stay one swipe apart. */
    val unitId: Int,
    /** Hebrew display title, including both portions of a joined week. */
    val readingTitle: String,
    /** Formatted Hebrew date of the target reading's Shabbat. */
    val shabbatDate: String,
    /** Festival displacing the ordinary reading this week, when any. */
    val holidayName: String?,
    /** Formatted Hebrew date of the displaced festival Shabbat, when any. */
    val holidayShabbatDate: String?,
)

/**
 * Resolves the weekly parasha on the product's Israel schedule. On a festival
 * Shabbat the target is the next ordinary reading and the returned holiday
 * facts let the reader ask for confirmation exactly like MAUI.
 */
internal fun resolveWeeklyParasha(catalog: ParashaCatalog, hebrewDateNumber: Int): WeeklyParashaTarget? {
    val reading = SedraSchedule.weeklyReading(hebrewDateNumber, israel = true)
    val target = if (reading.hasParasha) {
        reading
    } else {
        SedraSchedule.nextRegularReading(hebrewDateNumber, israel = true)
    }
    val firstIndex = target.parashaIndexes.firstOrNull()
    val first = firstIndex?.let { catalog.units.getOrNull(it) }
    val headings = target.parashaIndexes.mapNotNull { catalog.units.getOrNull(it)?.heading }
    return first?.let {
        WeeklyParashaTarget(
            unitId = it.unitId,
            readingTitle = "פרשת ${headings.joinToString("-")}",
            shabbatDate = HebrewDateFormatting.formatDateNumber(target.shabbatDate),
            holidayName = reading.holidayName,
            holidayShabbatDate = reading.takeUnless { slot -> slot.hasParasha }
                ?.let { slot -> HebrewDateFormatting.formatDateNumber(slot.shabbatDate) },
        )
    }
}
