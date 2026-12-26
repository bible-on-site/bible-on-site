package com.tanah.daily929.dev.shell.calendar

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.tanah.daily929.dev.calendar.learning.CalendarMonth
import com.tanah.daily929.dev.calendar.learning.CalendarSelection
import com.tanah.daily929.dev.calendar.learning.CalendarViewMode

private const val SAVED_FIELDS = 6

/**
 * The view and scroll position of one calendar visit. It outlives the composed
 * screen so Back from the reader lands where the user left.
 */
internal class LearningCalendarState {
    var selection by mutableStateOf<CalendarSelection?>(null)
        private set

    var listState by mutableStateOf(LazyListState())
        private set

    /** Shows [newSelection]; a different period starts at its top. */
    fun show(newSelection: CalendarSelection) {
        val previous = selection
        if (previous != null && previous != newSelection) {
            listState = LazyListState()
        }
        selection = newSelection
    }

    fun save(): String? = selection?.let {
        listOf(
            it.view.ordinal,
            it.month.year,
            it.month.month,
            it.cycle ?: 0,
            listState.firstVisibleItemIndex,
            listState.firstVisibleItemScrollOffset,
        ).joinToString(",")
    }

    fun restore(saved: String?) {
        val fields = saved?.split(',')?.mapNotNull(String::toIntOrNull)
        if (fields?.size != SAVED_FIELDS) {
            return
        }
        val (view, year, month, cycle) = fields
        val (index, offset) = fields.takeLast(2)
        selection = CalendarSelection(
            view = CalendarViewMode.entries.getOrNull(view) ?: return,
            month = CalendarMonth(year, month),
            cycle = cycle.takeIf { it > 0 },
        )
        listState = LazyListState(index, offset)
    }
}
