package com.tanah.daily929.dev.calendar.learning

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
