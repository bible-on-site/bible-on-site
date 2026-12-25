package com.tanah.daily929.dev.reader.ui.perushim

/**
 * Validated interaction state of the perushim selector across recreation.
 * Query and list scroll survive close/open cycles in memory; process-death
 * restoration validates and reapplies the same triple atomically.
 */
data class PerushimSheetInteraction(
    /** Whether the compact selector sheet was logically open. */
    val open: Boolean,

    /** The selector search text. */
    val query: String,

    /** Vertical row-list scroll in pixels. */
    val listScrollY: Int,
)
