package com.tanah.daily929.dev.search.index

import com.tanah.daily929.dev.search.SearchPlainText
import com.tanah.daily929.dev.search.SearchText

/**
 * The on-device verses-index build — the exact port of the reference
 * `BuildVerseIndexAsync`: read every qri/ktiv segment grouped per pasuk from
 * the bundled scripture database, transform plain text and normalized tokens
 * per row, and import in one transaction with the durability posture of the
 * import window.
 */
object VersesIndexBuilder {
    /** The segment query — identical shape and ordering to the reference so rows are interchangeable. */
    private const val VERSES_QUERY =
        "SELECT perek_id AS PerekId, pasuk_id AS PasukNum, group_concat(value, ' ') AS Body FROM " +
            "(SELECT s.perek_id, s.pasuk_id, v.value FROM tanah_pasuk_segment s " +
            "JOIN tanah_pasuk_segment_value v ON v.id = s.id WHERE s.segment_type IN ('qri','ktiv') " +
            "ORDER BY s.perek_id, s.pasuk_id, s.id) GROUP BY perek_id, pasuk_id"

    /**
     * Reads the verses corpus rows out of the bundled content database —
     * the same connection edge the engine uses so host tests exercise the
     * identical query against JDBC SQLite.
     */
    fun readVerses(source: SearchIndexConnection): List<PreparedVerseRow> =
        source.queryRows(VERSES_QUERY).map { row ->
            PreparedVerseRow(
                perekId = (row["PerekId"] as? Number)?.toInt() ?: 0,
                pasukNumber = (row["PasukNum"] as? Number)?.toInt() ?: 0,
                body = row["Body"] as? String ?: "",
            )
        }

    /**
     * Whether the working index already carries [fingerprint] for verses;
     * the build only runs on a mismatch — the publish-last fingerprint
     * contract makes an interrupted import rebuild cleanly.
     */
    fun buildIfStale(
        index: SearchIndexConnection,
        source: SearchIndexConnection,
        fingerprint: String,
        seferOf: (Int) -> Int?,
        isCancelled: () -> Boolean,
    ): Boolean {
        val stored = SearchIndexSchema.storedFingerprint(index, SearchIndexSchema.TABLE_VERSES)
        if (stored == fingerprint) {
            return false
        }
        val verses = readVerses(source)
        val prepared = verses.mapNotNull { row ->
            if (isCancelled()) {
                throw SearchIndexCancellation
            }
            val seferId = seferOf(row.perekId) ?: return@mapNotNull null
            val text = SearchPlainText.extract(row.body)
            PreparedVerse(text, SearchText.normalize(text), row.perekId, row.pasukNumber, seferId)
        }
        runImportTransaction(index) {
            SearchIndexSchema.resetIndexTable(index, SearchIndexSchema.TABLE_VERSES)
            // The freshly recreated documents table assigns rowids 1..N in
            // insertion order — the same values sqlite-net's Insert reads back
            // through last_insert_rowid, without a per-row round-trip.
            var rowId = 0L
            for (verse in prepared) {
                if (isCancelled()) {
                    throw SearchIndexCancellation
                }
                rowId += 1
                index.execute(
                    "INSERT INTO main.verses_documents (rowid, Text, PerekId, PasukNum, PerushId, SeferId) " +
                        "VALUES (?, ?, ?, ?, 0, ?)",
                    listOf(rowId, verse.text, verse.perekId, verse.pasukNumber, verse.seferId),
                )
                index.execute(
                    "INSERT INTO main.${SearchIndexSchema.TABLE_VERSES} (rowid, Text) VALUES (?, ?)",
                    listOf(rowId, verse.tokens),
                )
            }
            SearchIndexSchema.publishIndexTable(index, SearchIndexSchema.TABLE_VERSES, fingerprint)
        }
        return true
    }

    /**
     * One table import in a single transaction. The delivered-index pipeline
     * builds this same file with synchronous=OFF and temp_store=MEMORY; mirror
     * those for the import window only — the journal stays WAL and NORMAL
     * durability is restored afterwards. The interrupted-build contract
     * (fingerprint publishes last) already covers a lost commit.
     */
    fun runImportTransaction(index: SearchIndexConnection, import: () -> Unit) {
        index.execute("PRAGMA synchronous=OFF")
        index.execute("PRAGMA temp_store=MEMORY")
        try {
            index.runInTransaction(import)
        } finally {
            index.execute("PRAGMA temp_store=DEFAULT")
            index.execute("PRAGMA synchronous=NORMAL")
        }
    }
}

/** One raw corpus row of the verses segment query before transformation. */
class PreparedVerseRow(
    /** Canonical perek id. */
    val perekId: Int,
    /** Pasuk number within the perek. */
    val pasukNumber: Int,
    /** The joined qri/ktiv segment text, HTML-capable. */
    val body: String,
)

/** One verse fully prepared for import — plain text, tokens and sefer resolved. */
class PreparedVerse(
    /** Plain text stored in the documents table. */
    val text: String,
    /** Normalized tokens indexed in the FTS table. */
    val tokens: String,
    /** Canonical perek id. */
    val perekId: Int,
    /** Pasuk number within the perek. */
    val pasukNumber: Int,
    /** Owning sefer id for book scoping. */
    val seferId: Int,
)
