package com.tanah.daily929.dev.debugshell

import com.tanah.daily929.dev.content.AtomicFileRename
import com.tanah.daily929.dev.content.SqliteAccessException
import com.tanah.daily929.dev.content.SqliteDatabase
import com.tanah.daily929.dev.content.SqliteDatabaseFactory
import com.tanah.daily929.dev.migration.LegacyDownloadedContentReferences
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject

private const val REPORT_SCHEMA_VERSION = 1
private const val REPORT_PROBE_NAME = "content-references"
private const val STATUS_SUCCESS = "success"
private const val STATUS_FAILURE = "failure"
private const val REPORT_DIRECTORY = "debug-contract-shell"
private const val REPORT_FILE_NAME = "content-references-probe-report.json"
private const val FILES_DIRECTORY = "files"
private const val CACHE_DIRECTORY = "cache"
private const val HASH_BUFFER_BYTES = 256 * 1024

/** Machine-readable state emitted by the debug-only downloaded-content references probe. */
@Serializable
internal data class ContentReferencesProbeReport(
    val schemaVersion: Int,
    val probe: String,
    val status: String,
    val applicationId: String,
    val recitation: ContentReferencesRecitationReport,
    val notes: ContentReferencesNotesReport,
    val verdicts: ContentReferencesVerdicts,
    val error: String? = null,
)

/** Recitation extension-directory measurements and per-entry classifications. */
@Serializable
internal data class ContentReferencesRecitationReport(
    val directory: String,
    val directoryPresent: Boolean,
    val entries: List<ContentReferencesRecitationEntry>,
    val verifiedPlaybackCount: Int,
    val hashMismatchCount: Int,
    val fragmentCount: Int,
    val unrecognizedCount: Int,
)

/** One measured recitation entry; classification values mirror the shared classifier. */
@Serializable
internal data class ContentReferencesRecitationEntry(
    val fileName: String,
    val sizeBytes: Long,
    val sha256: String,
    val classification: String,
    val oggVariant: Boolean? = null,
)

/** Notes-pack measurements: payload files, metadata contract, and companion markers. */
@Serializable
internal data class ContentReferencesNotesReport(
    val databasePath: String,
    val database: ContentReferencesPayloadReport,
    val metadata: ContentReferencesNotesMetadataReport?,
    val removedMarkerPresent: Boolean,
    val rejectedMarker: ContentReferencesRejectedMarkerReport,
    val searchIndex: ContentReferencesSearchIndexReport,
)

/** Presence, size, and content hash of one payload file. */
@Serializable
internal data class ContentReferencesPayloadReport(
    val present: Boolean,
    val sizeBytes: Long? = null,
    val sha256: String? = null,
)

/** `_metadata` contract values read out of the notes database when it opened read-only. */
@Serializable
internal data class ContentReferencesNotesMetadataReport(
    val readable: Boolean,
    val schemaVersion: String?,
    val schemaVersionCompatible: Boolean,
    val buildTimestamp: Long?,
    val perushCatalogEntries: Int?,
    val supportsReuse: Boolean,
)

/** The rejected-generation marker state: presence plus the recorded generation text. */
@Serializable
internal data class ContentReferencesRejectedMarkerReport(
    val present: Boolean,
    val generation: String? = null,
)

/** Both search-index locations plus the generation pairing the adoption contract requires. */
@Serializable
internal data class ContentReferencesSearchIndexReport(
    val stagedPath: String,
    val staged: ContentReferencesPayloadReport,
    val cacheAdoptedPath: String,
    val cacheAdopted: ContentReferencesPayloadReport,
    val fingerprint: String? = null,
    val matchesNotesGeneration: Boolean = false,
)

/** Probe-local continuity verdicts the harness pins against seeded expectations. */
@Serializable
internal data class ContentReferencesVerdicts(
    val recitationReferencesResolve: Boolean,
    val notesDatabaseReusable: Boolean,
    val searchIndexPairsWithNotes: Boolean,
)

/**
 * Proves downloaded-content reference continuity across an in-place upgrade.
 * The probe measures the MAUI contract paths read-only — directory listings,
 * streaming content hashes, and SQLite metadata reads — and classifies them
 * through the shared migration classifier. It never writes outside its own
 * report file and never deletes anything.
 */
internal class ContentReferencesProbe(
    private val filesDirectory: File,
    private val cacheDirectory: File,
    private val reportFile: File,
    private val applicationId: String,
    private val atomicRename: AtomicFileRename,
    sqliteDatabaseFactory: SqliteDatabaseFactory,
) {
    private val sqliteReader = ContentReferencesSqliteReader(sqliteDatabaseFactory)

    fun run(): DebugShellProbeResult {
        val report = createReport()
        return try {
            writeReport(report)
            resultFor(report)
        } catch (_: IOException) {
            DebugShellProbeResult(
                kind = DebugShellProbeKind.CONTENT_REFERENCES,
                status = DebugShellProbeStatus.FAILURE,
                summary = "content references probe report write failed",
            )
        }
    }

    private fun createReport(): ContentReferencesProbeReport = try {
        val recitation = measureRecitation()
        val notes = measureNotes()
        ContentReferencesProbeReport(
            schemaVersion = REPORT_SCHEMA_VERSION,
            probe = REPORT_PROBE_NAME,
            status = STATUS_SUCCESS,
            applicationId = applicationId,
            recitation = recitation,
            notes = notes,
            verdicts = ContentReferencesVerdicts(
                recitationReferencesResolve = recitation.verifiedPlaybackCount > 0 &&
                    recitation.hashMismatchCount == 0,
                // Removal intent strictly dominates content presence in the owning app's
                // contract, so the verdict composes through the shared classifier rather
                // than the metadata measurement alone: a tombstoned database — the
                // interrupted-removal shape — is never reusable.
                notesDatabaseReusable = LegacyDownloadedContentReferences.notesDatabaseReusable(
                    metadata = notes.metadata?.let(::measurementOf),
                    removedMarkerPresent = notes.removedMarkerPresent,
                ),
                searchIndexPairsWithNotes = notes.searchIndex.matchesNotesGeneration,
            ),
            error = null,
        )
    } catch (error: IOException) {
        failureReport(error)
    } catch (error: SqliteAccessException) {
        failureReport(error)
    }

    private fun failureReport(error: Exception) = ContentReferencesProbeReport(
        schemaVersion = REPORT_SCHEMA_VERSION,
        probe = REPORT_PROBE_NAME,
        status = STATUS_FAILURE,
        applicationId = applicationId,
        recitation = ContentReferencesRecitationReport(
            directory = RECITATION_REPORT_DIRECTORY,
            directoryPresent = false,
            entries = emptyList(),
            verifiedPlaybackCount = 0,
            hashMismatchCount = 0,
            fragmentCount = 0,
            unrecognizedCount = 0,
        ),
        notes = ContentReferencesNotesReport(
            databasePath = NOTES_DATABASE_REPORT_PATH,
            database = ContentReferencesPayloadReport(present = false),
            metadata = null,
            removedMarkerPresent = false,
            rejectedMarker = ContentReferencesRejectedMarkerReport(present = false),
            searchIndex = ContentReferencesSearchIndexReport(
                stagedPath = NOTES_INDEX_STAGED_REPORT_PATH,
                staged = ContentReferencesPayloadReport(present = false),
                cacheAdoptedPath = NOTES_INDEX_CACHE_REPORT_PATH,
                cacheAdopted = ContentReferencesPayloadReport(present = false),
            ),
        ),
        verdicts = ContentReferencesVerdicts(
            recitationReferencesResolve = false,
            notesDatabaseReusable = false,
            searchIndexPairsWithNotes = false,
        ),
        error = error::class.simpleName ?: "Exception",
    )

    private fun measureRecitation(): ContentReferencesRecitationReport {
        val directory = File(filesDirectory, LegacyDownloadedContentReferences.RECITATION_DIRECTORY)
        val entries = if (directory.isDirectory) {
            directory.listFiles()
                ?.filter(File::isFile)
                ?.sortedBy(File::getName)
                ?.map(::measureRecitationEntry)
                .orEmpty()
        } else {
            emptyList()
        }
        return ContentReferencesRecitationReport(
            directory = RECITATION_REPORT_DIRECTORY,
            directoryPresent = directory.isDirectory,
            entries = entries,
            verifiedPlaybackCount = entries.count { it.classification == CLASSIFICATION_VERIFIED },
            hashMismatchCount = entries.count { it.classification == CLASSIFICATION_HASH_MISMATCH },
            fragmentCount = entries.count { it.classification == CLASSIFICATION_FRAGMENT },
            unrecognizedCount = entries.count { it.classification == CLASSIFICATION_UNRECOGNIZED },
        )
    }

    private fun measureRecitationEntry(file: File): ContentReferencesRecitationEntry {
        val measurement = LegacyDownloadedContentReferences.RecitationEntryMeasurement(
            fileName = file.name,
            sizeBytes = file.length(),
            sha256 = sha256Hex(file),
        )
        return when (
            val classification = LegacyDownloadedContentReferences.classifyRecitationEntry(measurement)
        ) {
            is LegacyDownloadedContentReferences.RecitationEntryClassification.VerifiedPlayback ->
                ContentReferencesRecitationEntry(
                    fileName = measurement.fileName,
                    sizeBytes = measurement.sizeBytes,
                    sha256 = measurement.sha256,
                    classification = CLASSIFICATION_VERIFIED,
                    oggVariant = classification.oggVariant,
                )

            is LegacyDownloadedContentReferences.RecitationEntryClassification.HashMismatch ->
                ContentReferencesRecitationEntry(
                    fileName = measurement.fileName,
                    sizeBytes = measurement.sizeBytes,
                    sha256 = measurement.sha256,
                    classification = CLASSIFICATION_HASH_MISMATCH,
                )

            is LegacyDownloadedContentReferences.RecitationEntryClassification.DownloadFragment ->
                ContentReferencesRecitationEntry(
                    fileName = measurement.fileName,
                    sizeBytes = measurement.sizeBytes,
                    sha256 = measurement.sha256,
                    classification = CLASSIFICATION_FRAGMENT,
                )

            is LegacyDownloadedContentReferences.RecitationEntryClassification.Unrecognized ->
                ContentReferencesRecitationEntry(
                    fileName = measurement.fileName,
                    sizeBytes = measurement.sizeBytes,
                    sha256 = measurement.sha256,
                    classification = CLASSIFICATION_UNRECOGNIZED,
                )
        }
    }

    private fun measureNotes(): ContentReferencesNotesReport {
        val databaseFile = File(filesDirectory, LegacyDownloadedContentReferences.NOTES_DATABASE_NAME)
        val database = measurePayload(databaseFile)
        val metadata = if (database.present) sqliteReader.readNotesMetadata(databaseFile) else null
        val removedMarker = File(
            filesDirectory,
            LegacyDownloadedContentReferences.NOTES_DATABASE_NAME +
                LegacyDownloadedContentReferences.REMOVED_MARKER_SUFFIX,
        )
        val rejectedMarker = File(
            filesDirectory,
            LegacyDownloadedContentReferences.NOTES_DATABASE_NAME +
                LegacyDownloadedContentReferences.REJECTED_MARKER_SUFFIX,
        )
        return ContentReferencesNotesReport(
            databasePath = NOTES_DATABASE_REPORT_PATH,
            database = database,
            metadata = metadata,
            removedMarkerPresent = removedMarker.isFile,
            rejectedMarker = ContentReferencesRejectedMarkerReport(
                present = rejectedMarker.isFile,
                generation = rejectedMarker.takeIf(File::isFile)?.readText(Charsets.UTF_8)?.trim(),
            ),
            searchIndex = measureSearchIndex(metadata),
        )
    }

    private fun measureSearchIndex(
        metadata: ContentReferencesNotesMetadataReport?,
    ): ContentReferencesSearchIndexReport {
        val stagedFile = File(filesDirectory, LegacyDownloadedContentReferences.NOTES_SEARCH_INDEX_STAGED_NAME)
        val cacheFile = File(cacheDirectory, LegacyDownloadedContentReferences.SEARCH_INDEX_CACHE_NAME)
        val staged = measurePayload(stagedFile)
        val cacheAdopted = measurePayload(cacheFile)
        val fingerprintSource = when {
            staged.present -> stagedFile
            cacheAdopted.present -> cacheFile
            else -> null
        }
        val fingerprint = fingerprintSource?.let(sqliteReader::readSearchIndexFingerprint)
        return ContentReferencesSearchIndexReport(
            stagedPath = NOTES_INDEX_STAGED_REPORT_PATH,
            staged = staged,
            cacheAdoptedPath = NOTES_INDEX_CACHE_REPORT_PATH,
            cacheAdopted = cacheAdopted,
            fingerprint = fingerprint,
            matchesNotesGeneration = LegacyDownloadedContentReferences.searchIndexMatchesNotesGeneration(
                fingerprint,
                metadata?.takeIf { it.readable }?.buildTimestamp,
            ),
        )
    }

    private fun measurePayload(file: File): ContentReferencesPayloadReport =
        if (file.isFile) {
            ContentReferencesPayloadReport(
                present = true,
                sizeBytes = file.length(),
                sha256 = sha256Hex(file),
            )
        } else {
            ContentReferencesPayloadReport(present = false)
        }

    // The report type carries every measurement field losslessly, so the verdict can
    // compose through the shared classifier instead of duplicating contract semantics.
    private fun measurementOf(metadata: ContentReferencesNotesMetadataReport) =
        LegacyDownloadedContentReferences.NotesMetadataMeasurement(
            schemaVersion = metadata.schemaVersion,
            buildTimestamp = metadata.buildTimestamp,
            perushCatalogEntries = metadata.perushCatalogEntries,
        )

    private fun writeReport(report: ContentReferencesProbeReport) {
        val parent = reportFile.parentFile
        if (parent != null && !parent.isDirectory && !parent.mkdirs()) {
            throw IOException("Could not create content references report directory")
        }
        val temporary = File(parent, ".${reportFile.name}.tmp")
        try {
            temporary.outputStream().use { output ->
                output.write(Json.encodeToString(report).toByteArray(Charsets.UTF_8))
                output.fd.sync()
            }
            atomicRename.rename(temporary, reportFile)
        } finally {
            if (temporary.isFile && !temporary.delete()) {
                temporary.deleteOnExit()
            }
        }
    }

    private fun resultFor(report: ContentReferencesProbeReport): DebugShellProbeResult {
        val status = when (report.status) {
            STATUS_SUCCESS -> DebugShellProbeStatus.SUCCESS
            else -> DebugShellProbeStatus.FAILURE
        }
        val summary = if (report.status == STATUS_SUCCESS) {
            "recitation verified=${report.recitation.verifiedPlaybackCount}; " +
                "notes reusable=${report.verdicts.notesDatabaseReusable}; " +
                "index paired=${report.verdicts.searchIndexPairsWithNotes}"
        } else {
            "content references probe failed: ${report.error ?: "unknown"}"
        }
        return DebugShellProbeResult(
            kind = DebugShellProbeKind.CONTENT_REFERENCES,
            status = status,
            summary = summary,
            details = listOf("machine report: $REPORT_RELATIVE_PATH"),
        )
    }

    companion object {
        private const val CLASSIFICATION_VERIFIED = "verified-playback"
        private const val CLASSIFICATION_HASH_MISMATCH = "hash-mismatch"
        private const val CLASSIFICATION_FRAGMENT = "download-fragment"
        private const val CLASSIFICATION_UNRECOGNIZED = "unrecognized"
        private const val RECITATION_REPORT_DIRECTORY =
            "$FILES_DIRECTORY/${LegacyDownloadedContentReferences.RECITATION_DIRECTORY}"
        private const val NOTES_DATABASE_REPORT_PATH =
            "$FILES_DIRECTORY/${LegacyDownloadedContentReferences.NOTES_DATABASE_NAME}"
        private const val NOTES_INDEX_STAGED_REPORT_PATH =
            "$FILES_DIRECTORY/${LegacyDownloadedContentReferences.NOTES_SEARCH_INDEX_STAGED_NAME}"
        private const val NOTES_INDEX_CACHE_REPORT_PATH =
            "$CACHE_DIRECTORY/${LegacyDownloadedContentReferences.SEARCH_INDEX_CACHE_NAME}"

        const val REPORT_RELATIVE_PATH = "$FILES_DIRECTORY/$REPORT_DIRECTORY/$REPORT_FILE_NAME"

        /** Resolves the machine-readable report path the upgrade harness polls. */
        fun reportFile(filesDirectory: File): File =
            File(File(filesDirectory, REPORT_DIRECTORY), REPORT_FILE_NAME)
    }
}

/**
 * Read-only SQLite metadata surface of the content references probe: the exact
 * contract queries the MAUI validation reads, behind the platform-neutral edge
 * so host tests script the answers. Every failure degrades to absent metadata —
 * the probe reports unreadability instead of crashing.
 */
private class ContentReferencesSqliteReader(
    private val sqliteDatabaseFactory: SqliteDatabaseFactory,
) {
    fun readNotesMetadata(databaseFile: File): ContentReferencesNotesMetadataReport {
        val measurement = try {
            sqliteDatabaseFactory.openReadOnly(databaseFile).use { database ->
                LegacyDownloadedContentReferences.NotesMetadataMeasurement(
                    schemaVersion = readMetadataValue(database, LegacyDownloadedContentReferences.SCHEMA_VERSION_KEY),
                    buildTimestamp = readMetadataValue(
                        database,
                        LegacyDownloadedContentReferences.BUILD_TIMESTAMP_KEY,
                    )?.toLongOrNull(),
                    perushCatalogEntries = readMetadataValue(
                        database,
                        LegacyDownloadedContentReferences.PERUSH_CATALOG_KEY,
                    )?.let(::countJsonObjectEntries),
                )
            }
        } catch (_: SqliteAccessException) {
            null
        }
        return ContentReferencesNotesMetadataReport(
            readable = measurement != null,
            schemaVersion = measurement?.schemaVersion,
            schemaVersionCompatible = LegacyDownloadedContentReferences
                .notesSchemaVersionCompatible(measurement?.schemaVersion),
            buildTimestamp = measurement?.buildTimestamp,
            perushCatalogEntries = measurement?.perushCatalogEntries,
            supportsReuse = measurement?.let(LegacyDownloadedContentReferences::notesMetadataSupportsReuse) == true,
        )
    }

    fun readSearchIndexFingerprint(indexFile: File): String? = try {
        sqliteDatabaseFactory.openReadOnly(indexFile).use { database ->
            database.query(
                "SELECT fingerprint FROM ${LegacyDownloadedContentReferences.SEARCH_METADATA_TABLE} " +
                    "WHERE name = ? LIMIT 1",
                listOf(LegacyDownloadedContentReferences.SEARCH_METADATA_NOTES_NAME),
            ) { row -> row.string("fingerprint") }
                .firstOrNull()
        }
    } catch (_: SqliteAccessException) {
        null
    }

    private fun readMetadataValue(database: SqliteDatabase, key: String): String? =
        database.query(
            "SELECT value FROM ${LegacyDownloadedContentReferences.METADATA_TABLE} WHERE key = ? LIMIT 1",
            listOf(key),
        ) { row -> row.string("value") }
            .firstOrNull()

    private fun countJsonObjectEntries(json: String): Int? = try {
        (Json.parseToJsonElement(json) as? JsonObject)?.jsonObject?.size
    } catch (_: IllegalArgumentException) {
        null
    }
}

private fun sha256Hex(file: File): String {
    val digest = MessageDigest.getInstance("SHA-256")
    file.inputStream().buffered(HASH_BUFFER_BYTES).use { input ->
        val buffer = ByteArray(HASH_BUFFER_BYTES)
        var read = input.read(buffer)
        while (read >= 0) {
            if (read > 0) {
                digest.update(buffer, 0, read)
            }
            read = input.read(buffer)
        }
    }
    return digest.digest().joinToString("") { byte -> "%02x".format(byte) }
}
