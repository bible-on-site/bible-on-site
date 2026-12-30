package com.tanah.daily929.dev.calendar.learning

import com.tanah.daily929.dev.calendar.HebrewCalendar

private const val WEEK_LENGTH = 7

/** One scrollable row of the calendar, keyed by the dates it shows. */
sealed interface CalendarRow {
    /** The month the row belongs to. */
    val month: CalendarMonth

    /** Stable list key. */
    val key: String

    /** Name and weekday letters above one mini-month. */
    data class Heading(override val month: CalendarMonth) : CalendarRow {
        override val key = "heading-${month.year}-${month.month}"
    }

    /** The [index]th week of [month]. */
    data class Week(override val month: CalendarMonth, val index: Int) : CalendarRow {
        override val key = "week-${month.year}-${month.month}-$index"
    }
}

/** Every row of the selected period, without resolving any day's assignment. */
fun LearningCalendarPolicy.rows(selection: CalendarSelection): List<CalendarRow> = when (selection.view) {
    CalendarViewMode.MONTH -> weekRows(selection.month)
    CalendarViewMode.YEAR -> months(selection.month.year).flatMap { listOf(CalendarRow.Heading(it)) + weekRows(it) }
    CalendarViewMode.CYCLE -> months(schedule.cycle(selection.cycle ?: 1))
        .flatMap { listOf(CalendarRow.Heading(it)) + weekRows(it) }
}

/**
 * The row to scroll to so that [month] is on screen: its first row, or with a
 * [day] of that month, the row just above the day's week.
 */
fun List<CalendarRow>.revealIndex(month: CalendarMonth, day: Int? = null): Int {
    val first = indexOfFirst { it.month == month }.coerceAtLeast(0)
    if (day == null) {
        return first
    }
    val week = (firstWeekday(month) + HebrewCalendar.HebrewDate.fromDateNumber(day).day - 1) / WEEK_LENGTH
    val heading = if (getOrNull(first) is CalendarRow.Heading) 1 else 0
    return (first + heading + week - 1).coerceAtLeast(first)
}

/** Picks a month or year, moving the full-cycle view to a cycle that shows it. */
fun LearningCalendarPolicy.revealMonth(selection: CalendarSelection, month: CalendarMonth): CalendarSelection {
    val picked = selection.copy(month = clamp(month))
    val shown = selection.cycle?.takeIf { selection.view == CalendarViewMode.CYCLE }
    if (shown == null || picked.month in months(schedule.cycle(shown))) {
        return picked
    }
    // A month between cycles belongs to none, so the next one to start is shown.
    val owner = displayedCycle(picked.copy(view = CalendarViewMode.MONTH))
        ?: schedule.cycleForDateOrUpcoming(picked.month.dateNumber(1))
    return picked.copy(cycle = owner.number.coerceAtMost(nextCycle.number))
}

private fun firstWeekday(month: CalendarMonth): Int =
    HebrewCalendar.dayOfWeek(unixDaysOf(month.dateNumber(1)))

private fun weekRows(month: CalendarMonth): List<CalendarRow> {
    val cells = firstWeekday(month) + HebrewCalendar.daysInMonth(month.year, month.month)
    return List((cells + WEEK_LENGTH - 1) / WEEK_LENGTH) { CalendarRow.Week(month, it) }
}
