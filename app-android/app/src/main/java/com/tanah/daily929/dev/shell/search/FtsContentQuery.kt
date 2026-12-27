package com.tanah.daily929.dev.shell.search

import kotlin.coroutines.CoroutineContext
import kotlinx.coroutines.ensureActive

internal enum class SearchTable(val sql: String) { VERSES("verses"), NOTES("notes") }

internal data class FtsHit(
    val rowId: Long,
    val perek: Int,
    val pasuk: Int,
    val perush: Int,
    val noteIdx: Int,
    val text: String?,
) {
    fun identity(table: SearchTable): Long = if (table == SearchTable.VERSES) {
        perek * CANONICAL_PASUK_MULTIPLIER + pasuk
    } else {
        rowId
    }
}

internal class FtsContentQuery(private val terms: List<String>, private val context: CoroutineContext) {
    fun find(
        db: SearchConnection,
        table: SearchTable,
        limit: Int,
        slim: Boolean = false,
        priorities: Map<Int, Int> = emptyMap(),
    ): List<FtsHit> {
        val matches = buildList<(SearchConnection) -> String> {
            add { quote(terms.joinToString(" ")) }
            if (terms.size <= MAX_QUERY_TERMS) {
                add { terms.joinToString(FTS_AND, transform = ::quote) }
                add { terms.joinToString(FTS_AND) { quote(it) + "*" } }
                add { fuzzy(it, table) }
            }
        }
        val budget = limit.coerceIn(1, MAX_LOCAL_SEARCH_RESULTS)
        val hits = linkedMapOf<Long, FtsHit>()
        for (match in matches) {
            context.ensureActive()
            val remaining = budget - hits.size
            if (remaining == 0) break
            val sql = FtsHitQuery(table, slim, priorities)
            val rows = sql.find(db, match(db), hits.keys, remaining)
            for (row in rows) {
                hits.putIfAbsent(row.identity(table), row)
                if (hits.size == budget) break
            }
        }
        return hits.values.toList()
    }

    private fun fuzzy(db: SearchConnection, table: SearchTable): String = terms.joinToString(FTS_AND) { term ->
        context.ensureActive()
        val edits = when {
            term.length < 4 -> 0
            term.length < 8 -> 1
            else -> 2
        }
        val choices = if (edits == 0) emptyList() else similarTerms(db, table, term, edits)
        (listOf(quote(term) + "*") + choices.map(::quote)).joinToString(" OR ", "(", ")")
    }

    private fun similarTerms(db: SearchConnection, table: SearchTable, term: String, edits: Int): List<String> {
        val candidates = db.rows(
            "SELECT term FROM ${table.sql}_vocab WHERE length(term) BETWEEN CAST(? AS INTEGER) AND CAST(? AS INTEGER)",
            listOf((term.length - edits).toString(), (term.length + edits).toString()),
        ) { it.getText(0) }
        return candidates.asSequence().filterNotNull()
            .filterNot { candidate -> candidate.startsWith(term) || candidate in terms }
            .map { candidate ->
                context.ensureActive()
                candidate to searchEditDistance(candidate, term, edits)
            }
            .filter { it.second <= edits }
            .sortedWith(compareBy({ it.second }, { it.first }))
            .take(MAX_FUZZY_EXPANSIONS)
            .map { it.first }.toList()
    }
}

private class FtsHitQuery(table: SearchTable, slim: Boolean, priorities: Map<Int, Int>) {
    private val name = table.sql
    private val verse = table == SearchTable.VERSES
    private val identity = if (verse) "d.PerekId * $CANONICAL_PASUK_MULTIPLIER + d.PasukNum" else "$name.rowid"
    private val body = if (slim) "d.NoteIdx, NULL" else "0, d.Text"
    private val rank = if (priorities.isEmpty()) "bm25($name)" else priorities.entries.joinToString(
        separator = " ", prefix = "CASE d.PerushId ", postfix = " ELSE 2147483647 END, bm25($name)",
    ) { (id, priority) -> "WHEN $id THEN $priority" }

    fun find(db: SearchConnection, match: String, seen: Set<Long>, remaining: Int): List<FtsHit> {
        val exclusion = if (seen.isEmpty()) "" else seen.joinToString(",", "AND $identity NOT IN (", ")")
        val limit = if (verse) remaining * 2 else remaining
        return db.rows(
            "SELECT $name.rowid, d.PerekId, d.PasukNum, d.PerushId, $body " +
                "FROM $name JOIN ${name}_documents d ON d.rowid = $name.rowid " +
                "WHERE $name MATCH ? $exclusion ORDER BY $rank, d.PerekId, d.PasukNum, $name.rowid LIMIT ?",
            listOf(match, limit.toString()),
            ::readHit,
        )
    }

    private fun readHit(row: SearchStatement): FtsHit {
        var column = 0
        return FtsHit(
            row.getLong(column++), row.getInt(column++), row.getInt(column++), row.getInt(column++),
            row.getInt(column++), row.getText(column),
        )
    }
}

private fun quote(term: String): String = '"' + term + '"'

private fun searchEditDistance(word: String, term: String, limit: Int): Int {
    var older = IntArray(term.length + 1)
    var previous = IntArray(term.length + 1) { it }
    var next = IntArray(term.length + 1)
    for (i in word.indices) {
        next[0] = i + 1
        for (j in term.indices) {
            val substitution = if (word[i] == term[j]) 0 else 1
            val distance = minOf(next[j] + 1, previous[j + 1] + 1, previous[j] + substitution)
            next[j + 1] = if (i > 0 && j > 0 && isTransposition(word, term, i, j)) {
                minOf(distance, older[j - 1] + 1)
            } else {
                distance
            }
        }
        if (next.min() > limit) return limit + 1
        val reusable = older
        older = previous
        previous = next
        next = reusable
    }
    return previous[term.length]
}

private fun isTransposition(word: String, term: String, i: Int, j: Int): Boolean =
    word[i] == term[j - 1] && word[i - 1] == term[j]

private const val CANONICAL_PASUK_MULTIPLIER = 1000L
private const val MAX_FUZZY_EXPANSIONS = 8
private const val FTS_AND = " AND "
