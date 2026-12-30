package com.tanah.daily929.dev.search.index

import java.io.File
import java.sql.DriverManager

/**
 * JDBC fixture builders for the search-index engine tests — a minimal verses
 * content database, a notes-pack metadata shell, and complete staged
 * delivered indexes in both layouts, all small enough to build in
 * milliseconds yet schema-faithful to what the pipeline ships.
 */
internal object SearchIndexFixtures {
    /** The verses generation marker. */
    const val GENERATED_AT = "test-generated-at"

    /** The notes generation marker. */
    const val BUILD_TIMESTAMP = "test-build-timestamp"
    private const val TABLE_VERSES = "verses"
    private const val TABLE_NOTES = "notes"
    /** Creates the bundled-scripture fixture: `_metadata` plus the segment pair the verses query joins. */
    fun createTanahDatabase(file: File, generatedAt: String, verses: List<FixtureVerse>) {
        withSchema(file) { statement ->
            statement.execute("CREATE TABLE _metadata (key TEXT PRIMARY KEY, value TEXT)")
            statement.execute("INSERT INTO _metadata VALUES ('generated_at', '$generatedAt')")
            statement.execute(
                "CREATE TABLE tanah_pasuk_segment (" +
                    "id INTEGER PRIMARY KEY, perek_id INTEGER, pasuk_id INTEGER, segment_type TEXT)",
            )
            statement.execute("CREATE TABLE tanah_pasuk_segment_value (id INTEGER PRIMARY KEY, value TEXT)")
            for (verse in verses) {
                statement.execute(
                    "INSERT INTO tanah_pasuk_segment VALUES " +
                        "(${verse.id}, ${verse.perekId}, ${verse.pasukNumber}, '${verse.segmentType}')",
                )
                statement.execute("INSERT INTO tanah_pasuk_segment_value VALUES (${verse.id}, '${verse.text}')")
            }
        }
    }

    /** Creates the notes-pack metadata shell — the engine only reads `_metadata` plus blobs through the source edge. */
    fun createNotesDatabase(file: File, buildTimestamp: String) {
        withSchema(file) { statement ->
            statement.execute("CREATE TABLE _metadata (key TEXT PRIMARY KEY, value TEXT)")
            statement.execute("INSERT INTO _metadata VALUES ('build_timestamp', '$buildTimestamp')")
        }
    }

    /**
     * Creates a complete staged delivered index: both tables published with
     * their fingerprints, notes in the slim (NoteIdx) or fat (Text) layout.
     */
    fun createDeliveredIndex(
        file: File,
        fingerprints: FixtureFingerprints,
        slimNotes: Boolean = true,
        versesDocs: List<FixtureIndexDoc> = emptyList(),
        notesDocs: List<FixtureIndexDoc> = emptyList(),
    ) {
        withSchema(file) { statement ->
            statement.execute("CREATE TABLE search_metadata (name TEXT PRIMARY KEY, fingerprint TEXT)")
            for ((table, fingerprint, docs) in listOf(
                Triple(TABLE_VERSES, fingerprints.verses, versesDocs),
                Triple(TABLE_NOTES, fingerprints.notes, notesDocs),
            )) {
                val slimNotesTable = table == TABLE_NOTES && slimNotes
                if (slimNotesTable) {
                    // The shipped slim layout carries note identity last; keep
                    // the fixture byte-schema faithful even though queries use names.
                    statement.execute(
                        "CREATE TABLE notes_documents (rowid INTEGER PRIMARY KEY, PerekId INTEGER, " +
                            "PasukNum INTEGER, PerushId INTEGER, SeferId INTEGER, NoteIdx INTEGER)",
                    )
                } else {
                    statement.execute(
                        "CREATE TABLE ${table}_documents (rowid INTEGER PRIMARY KEY, Text TEXT, " +
                            "PerekId INTEGER, PasukNum INTEGER, PerushId INTEGER, SeferId INTEGER)",
                    )
                }
                statement.execute(
                    "CREATE VIRTUAL TABLE $table USING fts5(Text, content='${table}_documents', content_rowid='rowid')",
                )
                for (doc in docs) {
                    if (slimNotesTable) {
                        statement.execute(
                            "INSERT INTO notes_documents VALUES (${doc.rowId}, ${doc.perekId}, " +
                                "${doc.pasukNumber}, ${doc.perushId}, ${doc.seferId}, ${doc.noteIdx})",
                        )
                    } else {
                        statement.execute(
                            "INSERT INTO ${table}_documents VALUES (${doc.rowId}, '${doc.text}', " +
                                "${doc.perekId}, ${doc.pasukNumber}, ${doc.perushId}, ${doc.seferId})",
                        )
                    }
                    statement.execute("INSERT INTO $table (rowid, Text) VALUES (${doc.rowId}, '${doc.tokens}')")
                }
                statement.execute("CREATE VIRTUAL TABLE ${table}_vocab USING fts5vocab($table, 'row')")
                statement.execute("INSERT INTO search_metadata VALUES ('$table', '$fingerprint')")
            }
        }
    }

    private fun withSchema(file: File, build: (java.sql.Statement) -> Unit) {
        file.parentFile?.mkdirs()
        if (file.exists()) {
            file.delete()
        }
        DriverManager.getConnection("jdbc:sqlite:${file.absolutePath}").use { connection ->
            connection.createStatement().use { statement ->
                build(statement)
            }
        }
    }
}

/** Verse/notes generation fingerprints of one staged delivered index. */
internal class FixtureFingerprints(
    /** Verses-table generation fingerprint. */
    val verses: String,
    /** Notes-table generation fingerprint. */
    val notes: String,
)

/** One verse row of the scripture fixture. */
internal class FixtureVerse(
    /** Shared segment/value id. */
    val id: Int,
    /** Canonical perek id. */
    val perekId: Int,
    /** Pasuk number. */
    val pasukNumber: Int,
    /** Segment type — qri/ktiv index, others skip. */
    val segmentType: String = "qri",
    /** Raw text. */
    val text: String,
)

/** Pasuk-row coordinate of a delivered-index fixture document. */
internal class FixtureDocLocation(
    /** Canonical perek id. */
    val perekId: Int,
    /** Pasuk number. */
    val pasukNumber: Int,
    /** Perush id — zero for verses. */
    val perushId: Int,
    /** Owning sefer id. */
    val seferId: Int,
    /** Slim notes identity. */
    val noteIdx: Int = 0,
)

/** One document row of a delivered-index fixture. */
internal class FixtureIndexDoc(
    /** FTS rowid shared with the documents table. */
    val rowId: Long,
    /** Plain text stored in fat layout. */
    val text: String,
    /** Normalized tokens indexed in FTS. */
    val tokens: String,
    /** Pasuk-row coordinate the documents columns carry. */
    val location: FixtureDocLocation,
) {
    /** Canonical perek id. */
    val perekId: Int get() = location.perekId

    /** Pasuk number. */
    val pasukNumber: Int get() = location.pasukNumber

    /** Perush id — zero for verses. */
    val perushId: Int get() = location.perushId

    /** Owning sefer id. */
    val seferId: Int get() = location.seferId

    /** Slim notes identity. */
    val noteIdx: Int get() = location.noteIdx
}
