package com.tanah.daily929.dev.shell.calendar

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.tanah.daily929.dev.calendar.learning.CalendarMonth
import com.tanah.daily929.dev.calendar.learning.CalendarSelection
import com.tanah.daily929.dev.calendar.learning.CalendarViewMode

private const val SAVED_FIELDS = 7
private const val SCROLL_FIELDS = 3

/**
 * The view and scroll position of one calendar visit. It outlives the composed
 * screen so Back from the reader lands where the user left.
 */
internal class LearningCalendarState {
    var selection by mutableStateOf<CalendarSelection?>(null)
        private set

    var listState by mutableStateOf(LazyListState())
        private set

    /** List items ahead of the date rows: the controls when they scroll with the grid. */
    private var leadingItems = 0

    /** Shows [newSelection]; a different period starts at its top. */
    fun show(newSelection: CalendarSelection) {
        val previous = selection
        if (previous != null && previous != newSelection) {
            listState = LazyListState()
        }
        selection = newSelection
    }

    /** Shows [newSelection] scrolled to date row [row]; the first row keeps the controls in view. */
    fun reveal(newSelection: CalendarSelection, row: Int) {
        selection = newSelection
        listState = LazyListState(if (row == 0) 0 else row + leadingItems)
    }

    /** Keeps the same date row on top when the controls move into or out of the list. */
    fun layOut(leading: Int) {
        if (leading == leadingItems) {
            return
        }
        val row = listState.firstVisibleItemIndex - leadingItems
        val offset = listState.firstVisibleItemScrollOffset
        leadingItems = leading
        listState = if (row < 0 || (row == 0 && offset == 0)) {
            LazyListState()
        } else {
            LazyListState(row + leading, offset)
        }
    }

    fun save(): String? = selection?.let {
        listOf(
            it.view.ordinal,
            it.month.year,
            it.month.month,
            it.cycle ?: 0,
            listState.firstVisibleItemIndex,
            listState.firstVisibleItemScrollOffset,
            leadingItems,
        ).joinToString(",")
    }

    fun restore(saved: String?) {
        val fields = saved?.split(',')?.mapNotNull(String::toIntOrNull)
        if (fields?.size != SAVED_FIELDS) {
            return
        }
        val (view, year, month, cycle) = fields
        val (index, offset, leading) = fields.takeLast(SCROLL_FIELDS)
        selection = CalendarSelection(
            view = CalendarViewMode.entries.getOrNull(view) ?: return,
            month = CalendarMonth(year, month),
            cycle = cycle.takeIf { it > 0 },
        )
        listState = LazyListState(index, offset)
        leadingItems = leading
    }
}
