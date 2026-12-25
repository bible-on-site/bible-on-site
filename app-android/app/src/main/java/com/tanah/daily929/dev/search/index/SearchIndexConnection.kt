package com.tanah.daily929.dev.search.index

/**
 * The minimal SQL execution edge the search-index engine needs — implemented
 * by the framework SQLite on device and by JDBC in host tests, so every piece
 * of engine logic above this boundary is host-verifiable against real SQLite
 * semantics (FTS5 MATCH, bm25, vocab tables, ATTACH).
 */
interface SearchIndexConnection {
    /** Filesystem path of the opened database — identity for swap/attach decisions. */
    val path: String

    /** Runs DDL/DML with positional arguments and no result rows. */
    fun execute(sql: String, arguments: List<Any?> = emptyList())

    /** Runs a query and materializes rows as label-keyed maps. */
    fun queryRows(sql: String, arguments: List<Any?> = emptyList()): List<Map<String, Any?>>

    /** Reads a single text scalar, or null when no row or a NULL value. */
    fun scalarText(sql: String, arguments: List<Any?> = emptyList()): String?

    /** Runs [block] inside one transaction, committing on success and rolling back on throw. */
    fun runInTransaction(block: () -> Unit)

    /** Closes the connection; never throws. */
    fun close()
}

/** Opens [SearchIndexConnection]s — the platform seam the engine is wired with. */
fun interface SearchIndexConnectionFactory {
    /** Opens [path] for read-write access, creating the file when missing. */
    fun open(path: String): SearchIndexConnection
}

/** One FTS hit row of the index query pipeline. */
class SearchIndexHitRow(
    /** FTS rowid shared with the documents table. */
    val rowId: Long,
    /** Canonical perek id. */
    val perekId: Int,
    /** Pasuk number within the perek. */
    val pasukNumber: Int,
    /** Perush id — zero for verses rows. */
    val perushId: Int,
    /** Note index within the pasuk — slim notes identity. */
    val noteIdx: Int,
) {
    /** Fat-layout body text, or the slim placeholder until bodies resolve. */
    var body: String = ""
}
