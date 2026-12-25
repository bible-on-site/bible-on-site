package com.tanah.daily929.dev.shell

/** Process-death restoration payload of the reader's transient perushim interaction. */
internal data class ReaderInteractionRestore(
    /** Whether the commentary sheet was open. */
    val sheetOpen: Boolean,
    /** Live sheet search query. */
    val sheetQuery: String,
    /** Sheet list scroll position in pixels. */
    val sheetScrollY: Int,
    /** Focused pasuk number, or null when the overlay was closed. */
    val focusedPasukNum: Int?,
    /** Session commentary checkbox ids in click order. */
    val checkedPerushim: List<Int>,
)
