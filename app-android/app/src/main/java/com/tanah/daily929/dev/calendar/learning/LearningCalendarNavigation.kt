package com.tanah.daily929.dev.calendar.learning

/** The three calendar views. */
enum class CalendarViewMode {
    /** One month grid. */
    MONTH,

    /** The mini-months of one Hebrew year. */
    YEAR,

    /** The mini-months of one full cycle. */
    CYCLE,
}

/** What the user is looking at. */
data class CalendarSelection(
    /** Active view. */
    val view: CalendarViewMode,
    /** Viewed month; the year view uses its year. */
    val month: CalendarMonth,
    /** Cycle chosen for the full-cycle view, null until one is needed. */
    val cycle: Int? = null,
)

/** The selection of a freshly opened calendar. */
fun LearningCalendarPolicy.initialSelection() =
    CalendarSelection(CalendarViewMode.MONTH, clamp(CalendarMonth.of(today)))

/** Re-applies the reachable range after the learning date changes. */
fun LearningCalendarPolicy.normalize(selection: CalendarSelection) = selection.copy(
    month = clamp(selection.month),
    cycle = selection.cycle?.coerceIn(1, nextCycle.number),
)

/** The cycle shown beside the period: the selected one, or the one the viewed month touches. */
fun LearningCalendarPolicy.displayedCycle(selection: CalendarSelection): StudyCycle? {
    if (selection.view == CalendarViewMode.CYCLE && selection.cycle != null) {
        return schedule.cycle(selection.cycle)
    }
    val days = days(selection.month).filterNotNull()
    return schedule.cycleForDate(days.first().dateNumber) ?: schedule.cycleForDate(days.last().dateNumber)
}

/** Switches views, choosing the full-cycle view's cycle on first use. */
fun LearningCalendarPolicy.selectView(selection: CalendarSelection, view: CalendarViewMode): CalendarSelection {
    val cycle = if (view == CalendarViewMode.CYCLE && selection.cycle == null) {
        displayedCycle(selection)?.number ?: 1
    } else {
        selection.cycle
    }
    return selection.copy(view = view, cycle = cycle)
}

/** Picks a year, keeping the month where the year has it. */
fun LearningCalendarPolicy.selectYear(selection: CalendarSelection, year: Int) =
    selection.copy(month = clamp(CalendarMonth(year, selection.month.month)))

/** Picks a cycle: shown directly in the full-cycle view, otherwise jumps to its first month. */
fun LearningCalendarPolicy.selectCycle(selection: CalendarSelection, number: Int): CalendarSelection {
    val cycle = number.coerceIn(1, nextCycle.number)
    return if (selection.view == CalendarViewMode.CYCLE) {
        selection.copy(cycle = cycle)
    } else {
        selection.copy(month = clamp(CalendarMonth.of(schedule.cycle(cycle).startDate)))
    }
}

/** Returns to today's month and cycle in the active view. */
fun LearningCalendarPolicy.goToToday(selection: CalendarSelection) = selection.copy(
    month = clamp(CalendarMonth.of(today)),
    cycle = (currentCycle ?: nextCycle).number,
)

/** Whether the previous-period button is enabled. */
fun LearningCalendarPolicy.canGoBack(selection: CalendarSelection): Boolean = when (selection.view) {
    CalendarViewMode.MONTH -> selection.month != minMonth
    CalendarViewMode.YEAR -> selection.month.year > minMonth.year
    CalendarViewMode.CYCLE -> (selection.cycle ?: 1) > 1
}

/** Whether the next-period button is enabled. */
fun LearningCalendarPolicy.canGoForward(selection: CalendarSelection): Boolean = when (selection.view) {
    CalendarViewMode.MONTH -> selection.month != maxMonth
    CalendarViewMode.YEAR -> selection.month.year < maxMonth.year
    CalendarViewMode.CYCLE -> (selection.cycle ?: 1) < nextCycle.number
}

/** The previous month, year or cycle of the active view. */
fun LearningCalendarPolicy.goBack(selection: CalendarSelection): CalendarSelection = when (selection.view) {
    CalendarViewMode.MONTH -> selection.copy(month = clamp(selection.month.previous()))
    CalendarViewMode.YEAR -> selectYear(selection, selection.month.year - 1)
    CalendarViewMode.CYCLE -> selectCycle(selection, (selection.cycle ?: 1) - 1)
}

/** The next month, year or cycle of the active view. */
fun LearningCalendarPolicy.goForward(selection: CalendarSelection): CalendarSelection = when (selection.view) {
    CalendarViewMode.MONTH -> selection.copy(month = clamp(selection.month.next()))
    CalendarViewMode.YEAR -> selectYear(selection, selection.month.year + 1)
    CalendarViewMode.CYCLE -> selectCycle(selection, (selection.cycle ?: 1) + 1)
}
