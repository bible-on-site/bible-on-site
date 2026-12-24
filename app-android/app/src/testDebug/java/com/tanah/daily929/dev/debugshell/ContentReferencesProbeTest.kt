package com.tanah.daily929.dev.debugshell

import com.tanah.daily929.dev.content.JavaAtomicFileRename
import com.tanah.daily929.dev.content.SqliteAccessException
import com.tanah.daily929.dev.content.SqliteDatabase
import com.tanah.daily929.dev.content.SqliteDatabaseFactory
import com.tanah.daily929.dev.content.SqliteRow
import com.tanah.daily929.dev.content.withTemporaryDirectory
import com.tanah.daily929.dev.migration.LegacyDownloadedContentReferences
import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private const val APPLICATION_ID = "com.tanah.daily929.dev.upgrade"
private const val STATUS_SUCCESS = "success"
private const val CLASSIFICATION_VERIFIED = "verified-playback"
private const val CLASSIFICATION_HASH_MISMATCH = "hash-mismatch"
private const val CLASSIFICATION_FRAGMENT = "download-fragment"
private const val ABC_CONTENT_SHA256 = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
private const val NOTES_BUILD_TIMESTAMP = 1_719_000_000L
private const val PERUSH_CATALOG_ENTRIES = 217
private const val EXPECTED_INDEX_FINGERPRINT = "v4:$NOTES_BUILD_TIMESTAMP:n2"

/** Host coverage for the debug-only downloaded-content references probe. */
class ContentReferencesProbeTest {
    /** Verifies hash-self-consistent payloads, contract metadata, and pairing surface in the report. */
    @Test
    fun probeReportsVerifiedContentReferences() = withHarnessFiles { files ->
        files.stageVerifiedRecitationPlayback()
        files.stageNotesDatabase()
        files.stageStagedSearchIndex()

        val result = files.probe().run()
        val report = files.readReport()

        assertEquals(DebugShellProbeStatus.SUCCESS, result.status)
        assertEquals(STATUS_SUCCESS, report.status)
        assertEquals(1, report.schemaVersion)
        assertEquals(APPLICATION_ID, report.applicationId)
        assertEquals(1, report.recitation.verifiedPlaybackCount)
        assertEquals(0, report.recitation.hashMismatchCount)
        val entry = report.recitation.entries.single()
        assertEquals(CLASSIFICATION_VERIFIED, entry.classification)
        assertEquals(ABC_CONTENT_SHA256, entry.sha256)
        assertEquals(true, entry.oggVariant)
        assertTrue(report.notes.database.present)
        assertEquals(true, report.notes.metadata?.readable)
        assertEquals("2", report.notes.metadata?.schemaVersion)
        assertEquals(true, report.notes.metadata?.schemaVersionCompatible)
        assertEquals(NOTES_BUILD_TIMESTAMP, report.notes.metadata?.buildTimestamp)
        assertEquals(PERUSH_CATALOG_ENTRIES, report.notes.metadata?.perushCatalogEntries)
        assertEquals(true, report.notes.metadata?.supportsReuse)
        assertTrue(report.notes.searchIndex.staged.present)
        assertFalse(report.notes.searchIndex.cacheAdopted.present)
        assertEquals(EXPECTED_INDEX_FINGERPRINT, report.notes.searchIndex.fingerprint)
        assertTrue(report.notes.searchIndex.matchesNotesGeneration)
        assertTrue(report.verdicts.recitationReferencesResolve)
        assertTrue(report.verdicts.notesDatabaseReusable)
        assertTrue(report.verdicts.searchIndexPairsWithNotes)
    }

    /** Verifies the cache-adopted index arrangement is measured when nothing is staged. */
    @Test
    fun probeReadsFingerprintFromTheCacheAdoptedIndexWhenNothingIsStaged() = withHarnessFiles { files ->
        files.stageNotesDatabase()
        files.stageCacheAdoptedSearchIndex()

        files.probe().run()
        val report = files.readReport()

        assertFalse(report.notes.searchIndex.staged.present)
        assertTrue(report.notes.searchIndex.cacheAdopted.present)
        assertEquals(EXPECTED_INDEX_FINGERPRINT, report.notes.searchIndex.fingerprint)
        assertTrue(report.notes.searchIndex.matchesNotesGeneration)
    }

    /** Verifies corrupt payload bytes classify as hash mismatches and break the resolve verdict. */
    @Test
    fun probeReportsHashMismatchForTamperedPlaybackBytes() = withHarnessFiles { files ->
        files.stageRecitationEntry("$ABC_CONTENT_SHA256.ogg", "tampered".toByteArray())

        files.probe().run()
        val report = files.readReport()

        assertEquals(0, report.recitation.verifiedPlaybackCount)
        assertEquals(1, report.recitation.hashMismatchCount)
        assertEquals(CLASSIFICATION_HASH_MISMATCH, report.recitation.entries.single().classification)
        assertFalse(report.verdicts.recitationReferencesResolve)
    }

    /** Verifies fragments and foreign files classify distinctly from playable content. */
    @Test
    fun probeClassifiesFragmentsAndUnrecognizedEntries() = withHarnessFiles { files ->
        files.stageVerifiedRecitationPlayback()
        files.stageRecitationEntry("$ABC_CONTENT_SHA256.ogg.download", "partial".toByteArray())
        files.stageRecitationEntry("foreign.txt", "x".toByteArray())

        files.probe().run()
        val report = files.readReport()

        assertEquals(1, report.recitation.verifiedPlaybackCount)
        assertEquals(1, report.recitation.fragmentCount)
        assertEquals(1, report.recitation.unrecognizedCount)
        assertTrue(report.verdicts.recitationReferencesResolve)
        assertEquals(
            CLASSIFICATION_FRAGMENT,
            report.recitation.entries.first { it.fileName.endsWith(".download") }.classification,
        )
    }

    /** Verifies the removal tombstone and rejected generation are measured without being acted on. */
    @Test
    fun probeReportsCompanionMarkersVerbatim() = withHarnessFiles { files ->
        files.stageNotesRemovedMarker()
        files.stageNotesRejectedMarker("1718000000")

        files.probe().run()
        val report = files.readReport()

        assertTrue(report.notes.removedMarkerPresent)
        assertTrue(report.notes.rejectedMarker.present)
        assertEquals("1718000000", report.notes.rejectedMarker.generation)
        assertFalse(report.notes.database.present)
        assertNull(report.notes.metadata)
        assertFalse(report.verdicts.notesDatabaseReusable)
    }

    /** Verifies the interrupted-removal shape: tombstone plus a valid database is never reusable. */
    @Test
    fun probeVerdictHonorsRemovalTombstoneOverValidDatabaseMetadata() = withHarnessFiles { files ->
        files.stageNotesDatabase()
        files.stageNotesRemovedMarker()

        files.probe().run()
        val report = files.readReport()

        // Measurements surface verbatim — the database is present and its metadata valid —
        // while the verdict follows the removal intent: MAUI writes the tombstone before
        // deleting the database, so both existing means removal interrupted mid-flight and
        // the content counts as removed.
        assertTrue(report.notes.database.present)
        assertEquals(true, report.notes.metadata?.supportsReuse)
        assertTrue(report.notes.removedMarkerPresent)
        assertFalse(report.verdicts.notesDatabaseReusable)
    }

    /** Verifies a database the sqlite edge cannot open reports unreadable metadata, not a crash. */
    @Test
    fun probeReportsUnreadableMetadataWhenSqliteOpenFails() = withHarnessFiles { files ->
        files.stageNotesDatabaseBytes("not sqlite".toByteArray())

        files.probe(sqliteFactory = FailingSqliteDatabaseFactory).run()
        val report = files.readReport()

        assertTrue(report.notes.database.present)
        assertEquals(false, report.notes.metadata?.readable)
        assertFalse(report.verdicts.notesDatabaseReusable)
    }

    /** Verifies an empty sandbox reports clean absence instead of fabricated content. */
    @Test
    fun probeReportsCleanAbsenceWithoutStagedContent() = withHarnessFiles { files ->
        val result = files.probe().run()
        val report = files.readReport()

        assertEquals(DebugShellProbeStatus.SUCCESS, result.status)
        assertFalse(report.recitation.directoryPresent)
        assertEquals(0, report.recitation.entries.size)
        assertFalse(report.notes.database.present)
        assertFalse(report.notes.removedMarkerPresent)
        assertFalse(report.verdicts.recitationReferencesResolve)
        assertFalse(report.verdicts.notesDatabaseReusable)
    }

    private fun withHarnessFiles(test: (HarnessFiles) -> Unit) = withTemporaryDirectory { directory ->
        test(HarnessFiles(directory))
    }

    private class HarnessFiles(rootDirectory: File) {
        private val filesDirectory = File(rootDirectory, "files")
        private val cacheDirectory = File(rootDirectory, "cache")
        private val reportFile = ContentReferencesProbe.reportFile(filesDirectory)

        fun stageVerifiedRecitationPlayback() {
            // The file name encodes the SHA-256 of the exact three bytes "abc".
            stageRecitationEntry("$ABC_CONTENT_SHA256.ogg", "abc".toByteArray())
        }

        fun stageRecitationEntry(fileName: String, bytes: ByteArray) {
            val directory = File(filesDirectory, LegacyDownloadedContentReferences.RECITATION_DIRECTORY)
            directory.mkdirs()
            File(directory, fileName).writeBytes(bytes)
        }

        fun stageNotesDatabase() {
            stageNotesDatabaseBytes("sqlite-bytes-fixture".toByteArray())
        }

        fun stageNotesDatabaseBytes(bytes: ByteArray) {
            filesDirectory.mkdirs()
            File(filesDirectory, LegacyDownloadedContentReferences.NOTES_DATABASE_NAME).writeBytes(bytes)
        }

        fun stageStagedSearchIndex() {
            filesDirectory.mkdirs()
            File(filesDirectory, LegacyDownloadedContentReferences.NOTES_SEARCH_INDEX_STAGED_NAME)
                .writeBytes("index-bytes-fixture".toByteArray())
        }

        fun stageCacheAdoptedSearchIndex() {
            cacheDirectory.mkdirs()
            File(cacheDirectory, LegacyDownloadedContentReferences.SEARCH_INDEX_CACHE_NAME)
                .writeBytes("index-bytes-fixture".toByteArray())
        }

        fun stageNotesRemovedMarker() {
            filesDirectory.mkdirs()
            File(
                filesDirectory,
                LegacyDownloadedContentReferences.NOTES_DATABASE_NAME +
                    LegacyDownloadedContentReferences.REMOVED_MARKER_SUFFIX,
            ).writeText("2026-01-01T00:00:00Z", Charsets.UTF_8)
        }

        fun stageNotesRejectedMarker(generation: String) {
            filesDirectory.mkdirs()
            File(
                filesDirectory,
                LegacyDownloadedContentReferences.NOTES_DATABASE_NAME +
                    LegacyDownloadedContentReferences.REJECTED_MARKER_SUFFIX,
            ).writeText(generation, Charsets.UTF_8)
        }

        fun probe(sqliteFactory: SqliteDatabaseFactory = ScriptedSqliteDatabaseFactory): ContentReferencesProbe =
            ContentReferencesProbe(
                filesDirectory = filesDirectory,
                cacheDirectory = cacheDirectory,
                reportFile = reportFile,
                applicationId = APPLICATION_ID,
                atomicRename = JavaAtomicFileRename,
                sqliteDatabaseFactory = sqliteFactory,
            )

        fun readReport(): ContentReferencesProbeReport =
            Json.decodeFromString(reportFile.readText(Charsets.UTF_8))
    }
}

/** Scriptable metadata answers keyed by the contract queries the probe issues. */
private object ScriptedSqliteDatabaseFactory : SqliteDatabaseFactory {
    override fun openReadOnly(databaseFile: File): SqliteDatabase {
        val metadataAnswers = when (databaseFile.name) {
            LegacyDownloadedContentReferences.NOTES_DATABASE_NAME -> mapOf(
                LegacyDownloadedContentReferences.SCHEMA_VERSION_KEY to "2",
                LegacyDownloadedContentReferences.BUILD_TIMESTAMP_KEY to "$NOTES_BUILD_TIMESTAMP",
                LegacyDownloadedContentReferences.PERUSH_CATALOG_KEY to
                    buildJsonObject {
                        for (index in 1..PERUSH_CATALOG_ENTRIES) {
                            put("$index", "perush$index")
                        }
                    }.toString(),
            )

            else -> emptyMap()
        }
        return ScriptedSqliteDatabase(metadataAnswers)
    }
}

private class ScriptedSqliteDatabase(
    private val metadataAnswers: Map<String, String>,
) : SqliteDatabase {
    override fun <T> query(
        sql: String,
        arguments: List<String?>,
        mapper: (SqliteRow) -> T,
    ): List<T> {
        val value = when {
            sql.contains("search_metadata") -> EXPECTED_INDEX_FINGERPRINT
            else -> arguments.firstOrNull()?.let(metadataAnswers::get)
        } ?: return emptyList()
        val column = if (sql.contains("search_metadata")) "fingerprint" else "value"
        return listOf(mapper(SqliteRow(mapOf(column to value))))
    }

    override fun close() = Unit
}

private object FailingSqliteDatabaseFactory : SqliteDatabaseFactory {
    override fun openReadOnly(databaseFile: File): SqliteDatabase =
        throw SqliteAccessException("fixture open failure", IOExceptionFailure())
}

private class IOExceptionFailure : Exception("fixture")
