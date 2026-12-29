package com.tanah.daily929.dev.search.index

import com.tanah.daily929.dev.search.SearchOrdering
import com.tanah.daily929.dev.search.SearchSort

/**
 * The index row-query SQL pipeline — shared by every match tier. Split out of
 * [SearchIndexQueries] so MATCH-string construction and row execution each
 * stay focused units.
 */
internal object SearchIndexRowQueries {
    /**
     * The index query SQL — shared by every tier. Commentator era also breaks
     * relevance ties before the candidate limit.
     * Slim notes rows select the note identity instead of a text body.
     */
    internal fun queryRows(
        connection: SearchIndexConnection,
        table: String,
        match: String,
        selection: SearchIndexSelection,
        slimNotes: Boolean,
    ): List<SearchIndexHitRow> {
        val bookIds = selection.books.sorted()
        val placeholders = bookIds.joinToString(",") { "?" }
        val arguments = mutableListOf<Any?>(match)
        arguments.addAll(bookIds)
        var scopeSql = ""
        val contentScope = selection.contentScope
        if (contentScope != null) {
            scopeSql += " AND c.PerekId = ?"
            arguments.add(contentScope.perekId)
            contentScope.pasukNumber?.let { pasukNumber ->
                scopeSql += " AND c.PasukNum = ?"
                arguments.add(pasukNumber)
            }
        }
        val ordering = selection.ordering
        val orderSql = when {
            ordering.sort == SearchSort.GENERATION -> {
                val generationSql = generationCaseSql(table, ordering, arguments)
                "$generationSql, c.PerekId, c.PasukNum, $table.rowid"
            }
            table == SearchIndexSchema.TABLE_NOTES && ordering.commentaryYears.isNotEmpty() -> {
                val generationSql = generationCaseSql(table, ordering, arguments)
                "bm25($table), $generationSql, $table.rowid"
            }
            else -> "bm25($table), $table.rowid"
        }
        arguments.add(selection.limit)
        val bodySql = if (table == SearchIndexSchema.TABLE_NOTES && slimNotes) {
            "c.NoteIdx"
        } else {
            "c.Text AS Body"
        }
        val sql = "SELECT $table.rowid AS RowId, c.PerekId, c.PasukNum, c.PerushId, $bodySql FROM $table " +
            "JOIN ${table}_documents c ON c.rowid = $table.rowid " +
            "WHERE $table MATCH ? AND c.SeferId IN ($placeholders)$scopeSql " +
            "ORDER BY $orderSql LIMIT ?"
        return connection.queryRows(sql, arguments).map(::mapHitRow)
    }

    private fun generationCaseSql(table: String, ordering: SearchOrdering, arguments: MutableList<Any?>): String {
        val years = ordering.commentaryYears.entries.sortedBy { it.key }
        if (table != SearchIndexSchema.TABLE_NOTES || years.isEmpty()) {
            return "CASE WHEN c.PerushId = 0 THEN ${Int.MIN_VALUE} ELSE ${Int.MAX_VALUE} END"
        }
        val cases = years.joinToString(" ") { "WHEN ? THEN ?" }
        for (year in years) {
            arguments.add(year.key)
            arguments.add(year.value)
        }
        return "CASE c.PerushId $cases ELSE ${Int.MAX_VALUE} END"
    }

    private fun mapHitRow(row: Map<String, Any?>): SearchIndexHitRow {
        val hit = SearchIndexHitRow(
            rowId = (row["RowId"] as? Number)?.toLong() ?: 0,
            perekId = (row["PerekId"] as? Number)?.toInt() ?: 0,
            pasukNumber = (row["PasukNum"] as? Number)?.toInt() ?: 0,
            perushId = (row["PerushId"] as? Number)?.toInt() ?: 0,
            noteIdx = (row["NoteIdx"] as? Number)?.toInt() ?: 0,
        )
        hit.body = row["Body"] as? String ?: ""
        return hit
    }
}
