package com.tanah.daily929.dev.reader.perushim

import com.tanah.daily929.dev.search.SearchText

/** Inputs of one sheet content projection. */
data class PerushimSheetInput(
    /** Whether the bundled catalog opened. */
    val catalogAvailable: Boolean,
    /** Authoritative notes availability. */
    val notesAvailability: PerushimNotesAvailability,
    /** Chapter perushim in catalog order. */
    val perushim: List<Perush>,
    /** Raw search query. */
    val query: String,
)

/** Pure sheet filtering and exact empty-state copy resolution. */
object PerushimSheetLogic {
    /** Filters rows through shared normalization while preserving catalog priority order. */
    fun filter(perushim: List<Perush>, query: String): List<Perush> {
        val normalizedQuery = SearchText.normalize(query)
        if (normalizedQuery.isEmpty()) {
            return perushim
        }
        return perushim.filter { SearchText.normalize(it.name).contains(normalizedQuery) }
    }

    /** Exact empty message in the reference's precedence order, or null when rows exist. */
    fun emptyMessage(input: PerushimSheetInput, filteredCount: Int): String? = when {
        filteredCount > 0 -> null
        input.perushim.isNotEmpty() && SearchText.normalize(input.query).isNotEmpty() -> "לא נמצאו פירושים תואמים"
        !input.catalogAvailable -> "אין קטלוג פירושים"
        notesPending(input.notesAvailability) -> "טוען פירושים..."
        notesMissing(input.notesAvailability) -> "להוריד פירושים"
        else -> "אין פרשנות לפרק זה"
    }

    private fun notesPending(availability: PerushimNotesAvailability): Boolean =
        availability == PerushimNotesAvailability.NOT_DETERMINED ||
            availability == PerushimNotesAvailability.PENDING_MATERIALIZATION

    private fun notesMissing(availability: PerushimNotesAvailability): Boolean =
        availability == PerushimNotesAvailability.MISSING ||
            availability == PerushimNotesAvailability.REMOVED_BY_USER
}
