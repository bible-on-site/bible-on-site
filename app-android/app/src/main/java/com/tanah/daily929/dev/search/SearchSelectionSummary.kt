package com.tanah.daily929.dev.search

/**
 * Filter-chip summaries of the reference surface: default copy until the user
 * makes an explicit selection, `ללא בחירה` for none, one name for one, and
 * first-plus-count for many. An exact single sefer group collapses to its
 * group header.
 */
object SearchSelectionSummary {
    /** Generic selection summary used by kinds and as the books fallback. */
    fun describe(selected: List<String>, defaultText: String, explicitSelection: Boolean): String {
        if (!explicitSelection) {
            return defaultText
        }
        return when (selected.size) {
            0 -> "ללא בחירה"
            1 -> selected[0]
            else -> "${selected[0]} +${selected.size - 1}"
        }
    }

    /** Books summary, collapsing exactly one complete Torah/Neviim/Ketuvim group to its header. */
    fun books(
        selected: List<Pair<Int, String>>,
        explicitSelection: Boolean,
        groups: List<Pair<String, IntRange>> = emptyList(),
    ): String {
        if (explicitSelection) {
            val ids = selected.map { it.first }.toSet()
            for ((header, range) in groups) {
                if (ids == range.toSet()) {
                    return header
                }
            }
        }
        return describe(selected.map { it.second }, "היכן לחפש", explicitSelection)
    }
}
