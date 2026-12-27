package com.tanah.daily929.dev.calendar.learning

import com.tanah.daily929.dev.calendar.HebrewCalendar
import com.tanah.daily929.dev.catalog.LearningDayStatus
import com.tanah.daily929.dev.catalog.PerekSchedule

/** One Hebrew month in the uniform month numbering. */
data class CalendarMonth(
    /** Hebrew year. */
    val year: Int,
    /** Uniform month number. */
    val month: Int,
) {
    /** The chronologically following month. */
    fun next(): CalendarMonth {
        val order = HebrewCalendar.monthOrder(year)
        val index = order.indexOf(month)
        return if (index == order.lastIndex) {
            CalendarMonth(year + 1, HebrewCalendar.TISHREI)
        } else {
            CalendarMonth(year, order[index + 1])
        }
    }

    /** The chronologically preceding month. */
    fun previous(): CalendarMonth {
        val index = HebrewCalendar.monthOrder(year).indexOf(month)
        return if (index == 0) {
            CalendarMonth(year - 1, HebrewCalendar.ELUL)
        } else {
            CalendarMonth(year, HebrewCalendar.monthOrder(year)[index - 1])
        }
    }

    internal fun dateNumber(day: Int): Int = HebrewCalendar.HebrewDate(year, month, day).toDateNumber()

    /** Factory of the month containing a date. */
    companion object {
        /** The month containing the uniform YYYYMMDD [dateNumber]. */
        fun of(dateNumber: Int): CalendarMonth {
            val date = HebrewCalendar.HebrewDate.fromDateNumber(dateNumber)
            return CalendarMonth(date.year, date.month)
        }
    }
}

/**
 * The visible range of the calendar, mirroring the reference policy: from the
 * year of the first cycle through the end of the cycle after [today].
 * Requires a schedule with confirmed cycle data.
 */
class LearningCalendarPolicy(
    /** The loaded 929 schedule. */
    val schedule: PerekSchedule,
    /** Today's learning date as a uniform YYYYMMDD number. */
    val today: Int,
) {
    /** The cycle containing today, null inside a gap. */
    val currentCycle: StudyCycle? = schedule.cycleForDate(today)

    /** The last reachable cycle. */
    val nextCycle: StudyCycle =
        currentCycle?.let { schedule.cycle(it.number + 1) } ?: schedule.cycleForDateOrUpcoming(today)

    /** First reachable month. */
    val minMonth = CalendarMonth(CalendarMonth.of(schedule.cycle(1).startDate).year, HebrewCalendar.TISHREI)

    /** Last reachable month. */
    val maxMonth = CalendarMonth.of(nextCycle.endDate)

    /** [month] limited to the reachable range, mapping Adar variants into the target year. */
    fun clamp(month: CalendarMonth): CalendarMonth = when {
        month.year < minMonth.year -> minMonth
        month.year > maxMonth.year -> maxMonth
        else -> existing(month).takeIf { unixDaysOf(it.dateNumber(1)) <= unixDaysOf(maxMonth.dateNumber(1)) }
            ?: maxMonth
    }

    private fun existing(month: CalendarMonth): CalendarMonth {
        if (month.month in HebrewCalendar.monthOrder(month.year)) {
            return month
        }
        val adar = if (HebrewCalendar.isLeapYear(month.year)) HebrewCalendar.ADAR_TWO else HebrewCalendar.ADAR
        return CalendarMonth(month.year, adar)
    }

    /** The reachable months of [year] in chronological order. */
    fun months(year: Int): List<CalendarMonth> =
        HebrewCalendar.monthOrder(year).map { CalendarMonth(year, it) }.filter { clamp(it) == it }

    /** Every month touched by [cycle] in chronological order. */
    fun months(cycle: StudyCycle): List<CalendarMonth> {
        val end = CalendarMonth.of(cycle.endDate)
        return generateSequence(CalendarMonth.of(cycle.startDate)) { if (it == end) null else it.next() }.toList()
    }

    internal fun canExport(selection: CalendarSelection): Boolean {
        val eligible = listOfNotNull(currentCycle, nextCycle.takeIf { unixDaysOf(today) >= exportOpens(it) })
        if (selection.view == CalendarViewMode.CYCLE) {
            return eligible.any { it.number == selection.cycle }
        }
        val (year, month) = selection.month
        val wholeYear = selection.view == CalendarViewMode.YEAR
        return eligible.isNotEmpty() &&
            year in minMonth.year..maxMonth.year &&
            (wholeYear || month in HebrewCalendar.monthOrder(year)) &&
            canExportPeriod(selection.month, wholeYear, eligible.first(), eligible.last())
    }

    private fun canExportPeriod(
        period: CalendarMonth,
        wholeYear: Boolean,
        first: StudyCycle,
        last: StudyCycle,
    ): Boolean {
        val (year, month) = period
        val start = CalendarMonth(year, if (wholeYear) HebrewCalendar.TISHREI else month)
        val end = CalendarMonth(year, if (wholeYear) HebrewCalendar.ELUL else month)
        val firstDay = unixDaysOf(start.dateNumber(1))
        val lastDay = unixDaysOf(end.dateNumber(HebrewCalendar.daysInMonth(end.year, end.month)))
        return lastDay >= unixDaysOf(first.startDate) &&
            firstDay <= unixDaysOf(last.endDate) &&
            (first.number == 1 || firstDay > unixDaysOf(schedule.cycle(first.number - 1).endDate)) &&
            lastDay < unixDaysOf(schedule.cycle(last.number + 1).startDate)
    }

    private fun exportOpens(cycle: StudyCycle): Long {
        val start = HebrewCalendar.HebrewDate.fromDateNumber(cycle.startDate)
        val year = start.year - 1
        val month = when {
            start.month !in HebrewCalendar.monthOrder(year) && HebrewCalendar.isLeapYear(year) ->
                HebrewCalendar.ADAR_TWO
            start.month !in HebrewCalendar.monthOrder(year) -> HebrewCalendar.ADAR
            else -> start.month
        }
        val day = minOf(start.day, HebrewCalendar.daysInMonth(year, month))
        return unixDaysOf(CalendarMonth(year, month).dateNumber(day))
    }

    /** Leading nulls up to the weekday of the 1st, then every day of [month]. */
    fun days(month: CalendarMonth): List<CalendarDay?> {
        val days = (1..HebrewCalendar.daysInMonth(month.year, month.month)).map { day ->
            val resolved = schedule.calendarDay(month.dateNumber(day))
            if ((resolved.cycle ?: 0) > nextCycle.number) resolved.unscheduled() else resolved
        }
        return List<CalendarDay?>(days.first().dayOfWeek) { null } + days
    }

    private fun CalendarDay.unscheduled() = copy(
        status = LearningDayStatus.NONE,
        perekId = null,
        cycle = null,
        projected = false,
        reviewPerekIds = emptyList(),
    )
}
