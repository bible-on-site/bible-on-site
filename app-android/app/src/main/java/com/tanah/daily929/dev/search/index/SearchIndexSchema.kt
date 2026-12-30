package com.tanah.daily929.dev.search.index

import com.tanah.daily929.dev.search.SearchText

/**
 * Schema, fingerprint and lifecycle primitives of the disposable derived
 * FTS5 index — the exact port of the reference `SearchIndexService` layout
 * contract. The index file lives in the cache directory; the content
 * databases stay read-only.
 */
object SearchIndexSchema {
    /** The working index file name inside the cache directory. */
    const val INDEX_FILE_NAME = "hebrew-search.sqlite"

    /** The verses corpus table — always buildable from the bundled scripture. */
    const val TABLE_VERSES = "verses"

    /** The commentary corpus table — requires the installed pack. */
    const val TABLE_NOTES = "notes"

    /** The metadata key whose value the verses fingerprint binds to. */
    const val VERSES_CONTENT_KEY = "generated_at"

    /** The metadata key whose value the notes fingerprint binds to. */
    const val NOTES_CONTENT_KEY = "build_timestamp"

    /**
     * Stable identity of the indexed content: the generation marker stored in
     * the content DB folded into `v4:{id}:n{norm}` — the exact rendering the
     * reference and the delivered-index pipeline produce.
     */
    fun fingerprint(contentId: String): String = "v4:$contentId:n${SearchText.NORMALIZATION_VERSION}"

    /** Opens the working index's durability posture exactly like the reference. */
    fun openIndex(connection: SearchIndexConnection) {
        connection.execute("PRAGMA journal_mode=WAL")
        connection.execute("PRAGMA synchronous=NORMAL")
        connection.execute("CREATE TABLE IF NOT EXISTS search_metadata (name TEXT PRIMARY KEY, fingerprint TEXT)")
    }

    /** The stored fingerprint of [table], or null when the table never completed a build. */
    fun storedFingerprint(connection: SearchIndexConnection, table: String): String? =
        connection.scalarText("SELECT fingerprint FROM search_metadata WHERE name = ?", listOf(table))

    /**
     * Drops and recreates the FTS + document pair for [table] inside the import
     * transaction. `_content` is a reserved FTS shadow-table name — defensive
     * SQLite modes reject writes to it even with external content, so the
     * documents table is a plain user table exactly like the reference.
     * Every statement is qualified with `main.` because an ATTACHed staged
     * index would otherwise shadow the name resolution. Device-created tables
     * always carry the fat `Text` layout — the slim `NoteIdx` layout only ever
     * arrives inside pipeline-built delivered files.
     */
    fun resetIndexTable(connection: SearchIndexConnection, table: String) {
        connection.execute("DELETE FROM main.search_metadata WHERE name = ?", listOf(table))
        connection.execute("DROP TABLE IF EXISTS main.${table}_vocab")
        connection.execute("DROP TABLE IF EXISTS main.$table")
        connection.execute("DROP TABLE IF EXISTS main.${table}_content")
        connection.execute("DROP TABLE IF EXISTS main.${table}_documents")
        connection.execute(
            "CREATE TABLE main.${table}_documents (rowid INTEGER PRIMARY KEY, Text TEXT, " +
                "PerekId INTEGER, PasukNum INTEGER, PerushId INTEGER, SeferId INTEGER)",
        )
        connection.execute(
            "CREATE VIRTUAL TABLE main.$table USING fts5(Text, content='${table}_documents', content_rowid='rowid')",
        )
    }

    /**
     * Vocabulary, FTS merge and fingerprint — published only after a complete
     * import; an interrupted build is rebuilt on next launch exactly like the
     * reference contract.
     */
    fun publishIndexTable(connection: SearchIndexConnection, table: String, fingerprint: String) {
        connection.execute("CREATE VIRTUAL TABLE main.${table}_vocab USING fts5vocab($table, 'row')")
        connection.execute("INSERT INTO main.$table($table) VALUES ('optimize')")
        connection.execute("INSERT OR REPLACE INTO main.search_metadata VALUES (?, ?)", listOf(table, fingerprint))
    }

    /** Drops an index table whose content source is gone, including its metadata row. */
    fun clearTable(connection: SearchIndexConnection, table: String) {
        if (storedFingerprint(connection, table) == null) {
            return
        }
        connection.execute("DELETE FROM main.search_metadata WHERE name = ?", listOf(table))
        connection.execute("DROP TABLE IF EXISTS main.${table}_vocab")
        connection.execute("DROP TABLE IF EXISTS main.$table")
        connection.execute("DROP TABLE IF EXISTS main.${table}_content")
        connection.execute("DROP TABLE IF EXISTS main.${table}_documents")
    }

    /**
     * Whether `notes_documents` still stores the note text — the legacy fat
     * layout. A working index that does gets replaced by a matching slim
     * staged file even when the generation fingerprint already agrees.
     */
    fun notesDocumentsCarryText(connection: SearchIndexConnection): Boolean =
        connection.queryRows("SELECT name FROM pragma_table_info('notes_documents')")
            .any { it["name"] == "Text" }

    /** Whether the schema carries the superseded external-content layout the reference sweeps. */
    fun hasLegacyContentTables(connection: SearchIndexConnection): Boolean =
        connection.scalarText(
            "SELECT COUNT(*) FROM sqlite_schema WHERE name IN ('verses_content','notes_content')",
        )?.toLongOrNull()?.let { it > 0 } == true
}
