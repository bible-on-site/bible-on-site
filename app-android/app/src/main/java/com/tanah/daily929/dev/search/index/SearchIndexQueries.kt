package com.tanah.daily929.dev.search.index

import com.tanah.daily929.dev.search.SearchContentScope
import com.tanah.daily929.dev.search.SearchOrdering
import com.tanah.daily929.dev.search.SearchSort
import com.tanah.daily929.dev.search.SearchText

/**
 * Tiered FTS5 query construction and vocabulary expansion — the exact port
 * of the reference matching pipeline: exact phrase first, then exact words,
 * then prefix matches, then a fuzzy AND-clause form that only runs when
 * direct matches found nothing at all.
 */
object SearchIndexQueries {
    /** The hard query-shape guards of the reference: token count and term length bounds. */
    const val MAX_TOKENS = 16

    /** Maximum single-term length accepted into MATCH construction. */
    const val MAX_TERM_LENGTH = 64

    /** Hit budget bounds — clamped 1..50 exactly like the reference. */
    const val MIN_LIMIT = 1

    /** Upper hit budget bound. */
    const val MAX_LIMIT = 50

    /** Bounded top-K of spelling alternatives kept per term in the fuzzy tier. */
    private const val EXPANSION_KEPT = 24

    /** The FTS5 boolean AND keyword joining the exact/prefix tiers. */
    private const val AND = " AND "

    /** One exactly-quoted term — the quoting shape shared by every direct tier. */
    private fun quote(term: String): String = "\"" + term + "\""

    /** Whether [terms] are a shape the content search may execute at all. */
    fun termsAcceptable(terms: List<String>): Boolean =
        terms.isNotEmpty() && terms.size <= MAX_TOKENS && terms.none { it.length > MAX_TERM_LENGTH }

    /** Tier 1 — the exact phrase as one quoted MATCH string. */
    fun phraseMatch(terms: List<String>): String = "\"" + terms.joinToString(" ") + "\""

    /** Tier 2 — exact words, each individually quoted, ANDed. */
    fun exactWordsMatch(terms: List<String>): String =
        terms.joinToString(AND) { quote(it) }

    /** Tier 3 — prefix matches, each quoted with the FTS5 prefix marker, ANDed. */
    fun prefixMatch(terms: List<String>): String =
        terms.joinToString(AND) { quote(it) + "*" }

    /**
     * Tier 4 — the fuzzy AND-clause form: per term, the exact-prefix alternative
     * ORed with the bounded spelling-expansion candidates. Runs only when the
     * direct tiers found nothing, so spelling tolerance never holds direct
     * matches behind a full vocabulary scan.
     */
    fun fuzzyMatch(
        connection: SearchIndexConnection,
        table: String,
        terms: List<String>,
        isCancelled: () -> Boolean,
    ): String {
        val clauses = mutableListOf<String>()
        for (term in terms) {
            if (isCancelled()) {
                throw SearchIndexCancellation
            }
            val edits = SearchText.maxEdits(term)
            val alternatives = if (edits == 0) {
                emptyList()
            } else {
                vocabularyScan(connection, table, term, edits)
            }
            val expanded = expandTerm(alternatives, term, edits, isCancelled)
            clauses.add(expanded.joinToString(" OR ", prefix = "(", postfix = ")") { it })
        }
        return clauses.joinToString(AND)
    }

    private fun vocabularyScan(
        connection: SearchIndexConnection,
        table: String,
        term: String,
        edits: Int,
    ): List<String> =
        connection.queryRows(
            "SELECT term FROM ${table}_vocab WHERE length(term) BETWEEN ? AND ?",
            listOf(term.length - edits, term.length + edits),
        ).mapNotNull { it["term"] as? String }

    /**
     * Bounded top-K spelling expansion — insert into the sorted kept list only
     * when the candidate ranks inside it, never materializing a full sort of
     * the vocabulary. Rank: distance first, then ordinal term — exactly the
     * reference's comparer.
     */
    internal fun expandTerm(
        vocabulary: List<String>,
        term: String,
        edits: Int,
        isCancelled: () -> Boolean,
    ): List<String> {
        val best = sortedSetOf(
            compareBy<Pair<String, Int>> { it.second }.thenBy { it.first },
        )
        for (candidate in vocabulary) {
            if (isCancelled()) {
                throw SearchIndexCancellation
            }
            // A term that cannot reach the worst kept rank on characters alone
            // skips the distance pass exactly like the reference.
            val hopeless = best.size == EXPANSION_KEPT && best.last().second == 0 && candidate >= best.last().first
            val distance = if (hopeless) edits + 1 else SearchText.distance(candidate, term, edits)
            if (distance <= edits) {
                best.add(candidate to distance)
                if (best.size > EXPANSION_KEPT) {
                    best.remove(best.last())
                }
            }
        }
        return listOf("\"$term\"*") + best.map { "\"${it.first}\"" }
    }

    /**
     * The index query SQL — shared by every tier. [generationCase] renders the
     * commentator-era CASE expression when generation ordering is active.
     * Slim notes rows select the note identity instead of a text body.
     */
    internal fun queryRows(
        connection: SearchIndexConnection,
        table: String,
        match: String,
        books: Set<Int>,
        limit: Int,
        ordering: SearchOrdering,
        slimNotes: Boolean,
        contentScope: SearchContentScope? = null,
    ): List<SearchIndexHitRow> {
        val bookIds = books.sorted()
        val placeholders = bookIds.joinToString(",") { "?" }
        val arguments = mutableListOf<Any?>(match)
        arguments.addAll(bookIds)
        var scopeSql = ""
        if (contentScope != null) {
            scopeSql += " AND c.PerekId = ?"
            arguments.add(contentScope.perekId)
            contentScope.pasukNumber?.let { pasukNumber ->
                scopeSql += " AND c.PasukNum = ?"
                arguments.add(pasukNumber)
            }
        }
        var orderSql = "bm25($table), $table.rowid"
        if (ordering.sort == SearchSort.GENERATION) {
            val generationSql = generationCaseSql(table, ordering, arguments)
            orderSql = "$generationSql, c.PerekId, c.PasukNum, $table.rowid"
        }
        arguments.add(limit)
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

/** Cooperative-cancellation signal of the synchronous index pipeline. */
object SearchIndexCancellation : RuntimeException("search index operation cancelled", null, false, false) {
    /** Reads the constant — deliberate control-flow exception with no stack. */
    private fun readResolve(): Any = SearchIndexCancellation
}
