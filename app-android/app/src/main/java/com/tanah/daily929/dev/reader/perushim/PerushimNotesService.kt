package com.tanah.daily929.dev.reader.perushim

import com.tanah.daily929.dev.content.AtomicFileRename
import com.tanah.daily929.dev.content.PackagedBinarySource
import com.tanah.daily929.dev.content.SqliteDatabaseFactory
import java.io.File
import java.io.IOException
import java.util.Date

/** Observable perushim download state for the preferences lifecycle controls. */
data class PerushimDownloadState(
    /** Whether a materialization operation is running. */
    val isDownloading: Boolean,
    /** Progress fraction when the delivery layer can measure one; offline materialization stays at zero. */
    val progress: Double,
    /** Whether the user cancelled the latest/current materialization; reset when a new one starts. */
    val cancellationRequested: Boolean,
)

/**
 * Availability, validation, materialization, and query service of the large
 * perushim notes database. Store/PAD delivery is outside the native slice; the
 * internal/debug lanes materialize the same payload offline from a compressed
 * app asset on explicit download. A `.removed` tombstone is authoritative and
 * initialization never resurrects a deliberate removal.
 */
class PerushimNotesService(
    dataDirectory: File,
    packagedPayloadSource: PackagedBinarySource?,
    databaseFactory: SqliteDatabaseFactory,
    private val catalogService: PerushimCatalogService,
    atomicRename: AtomicFileRename,
) {
    private val store = PerushimNotesStore(
        notesFile = File(dataDirectory, NOTES_DB_NAME),
        removedMarker = File(dataDirectory, REMOVED_MARKER_NAME),
        rejectedMarker = File(dataDirectory, REJECTED_MARKER_NAME),
        databaseFactory = databaseFactory,
        catalogService = catalogService,
    )
    private val payloadInstaller = PerushimPayloadInstaller(packagedPayloadSource, atomicRename)

    @Volatile
    private var isDownloadInProgress = false

    @Volatile
    private var downloadCancellationRequested = false

    /** Lifecycle observation registry shared by reader and preferences surfaces. */
    val events = PerushimNotesEventHub()

    /** Current availability; [refreshAvailability] performs the authoritative file probes. */
    val currentAvailability: PerushimNotesAvailability
        get() = if (isDownloadInProgress) PerushimNotesAvailability.PENDING_MATERIALIZATION else store.availability

    /** Whether compatible notes are open and queryable. */
    val isAvailable: Boolean
        get() = currentAvailability == PerushimNotesAvailability.AVAILABLE && store.connection != null

    /** Whether a `.removed` tombstone exists on disk. */
    val isRemovedByUser: Boolean
        get() = store.removedMarker.isFile

    /** Whether the local database file exists, regardless of validation state. */
    val hasLocalNotesFile: Boolean
        get() = store.notesFile.isFile

    /** Latest internal validation status for diagnostics. */
    val validationStatus: String
        get() = store.validationStatus

    /** Observable download state; offline materialization reports indeterminate zero progress. */
    val downloadState: PerushimDownloadState
        get() = PerushimDownloadState(
            isDownloading = isDownloadInProgress,
            progress = 0.0,
            cancellationRequested = downloadCancellationRequested,
        )

    /**
     * Re-checks availability on every reader/preferences appearance. A tombstone
     * wins over every file state; an externally appearing file is validated even
     * after a previous missing result, and an externally disappearing file closes
     * the retained handle.
     */
    fun refreshAvailability(): PerushimNotesAvailability = store.withLock {
        if (isDownloadInProgress) {
            PerushimNotesAvailability.PENDING_MATERIALIZATION
        } else {
            store.refreshAvailabilityLocked()
        }
    }

    /** Explicitly materializes/downloads the notes pack; returns true only for a validated install. */
    fun downloadNotes(): Boolean {
        val execution = store.withLock {
            val existingResult = store.validateExistingForDownloadLocked()
            if (existingResult != null) {
                DownloadExecution(valid = existingResult, operationCompleted = false)
            } else {
                performDownloadLocked()
            }
        }
        if (execution.operationCompleted) {
            events.notifyOperationCompleted()
        }
        return execution.valid
    }

    /** Cancels the running explicit materialization; the idle install affordance returns. */
    fun cancelDownload() {
        downloadCancellationRequested = true
    }

    /** Removes the app-owned notes copy after writing the deliberate-removal tombstone first. */
    fun removeNotes() {
        store.withLock {
            store.notesFile.parentFile?.mkdirs()
            try {
                store.removedMarker.writeText(Date().toString(), Charsets.UTF_8)
            } catch (ex: IOException) {
                throw IOException("Could not write perushim removal tombstone", ex)
            }
            store.closeConnectionLocked()
            PerushimNotesFiles.deleteNotesFiles(store.notesFile)
            store.validationStatus = "Removed by user"
            store.availability = PerushimNotesAvailability.REMOVED_BY_USER
        }
        events.notifyOperationCompleted()
    }

    /** Loads the compressed chapter object without decoding note strings. */
    fun loadChapter(perekId: Int): PerushNoteChapter? = PerushimNotesQueries.loadChapter(store, perekId)

    internal fun searchChapter(perekId: Int, visit: (PerushNoteRecord) -> Unit) {
        PerushimNotesQueries.chapterBytes(store, perekId)?.let { PerushNoteBlobCodec.visit(it, visit = visit) }
    }

    internal val searchIndexFingerprint: String?
        get() = store.withLock {
            if (store.refreshAvailabilityLocked() != PerushimNotesAvailability.AVAILABLE) return@withLock null
            val timestamp = store.connection?.query(
                "SELECT value FROM _metadata WHERE key = 'build_timestamp'",
            ) { it.string("value") }?.firstOrNull()?.takeIf { it.isNotBlank() }
            timestamp?.let { "v4:$it:n2" }
        }

    /** All stored perush metrics of one perek; older packs degrade to an empty map. */
    fun getPerushMetricsForPerek(perekId: Int): Map<Int, ReadingMetric> =
        PerushimNotesQueries.perushMetrics(store, perekId)

    /** Ordered stored note units for the requested perushim in one batched IN query. */
    fun getNoteProgressUnitsForPerek(
        perekId: Int,
        perushIds: Collection<Int>,
    ): Map<Int, List<ReadingProgressUnit>> = PerushimNotesQueries.noteUnits(store, perekId, perushIds)

    /** Builds the support diagnostics exported from the sheet's download/empty state. */
    fun diagnosticsText(): String {
        val state = refreshAvailability()
        return listOf(
            "=== Perushim notes diagnostics ===",
            "Time: ${Date()}",
            "Platform: Android",
            "IsAvailable: ${state == PerushimNotesAvailability.AVAILABLE}",
            "Availability: $state",
            "RemovedByUser: ${store.removedMarker.isFile}",
            "Notes validation: ${store.validationStatus}",
            "Installer failure: ${payloadInstaller.lastFailureDetail() ?: "none"}",
            "Local DB path: ${store.notesFile.absolutePath}",
            "Local DB exists: ${store.notesFile.isFile}",
            "Rejected generation marker exists: ${store.rejectedMarker.isFile}",
            "Catalog diagnostics: ${catalogService.unavailableDetail() ?: "available"}",
        ).joinToString("\n")
    }

    /** Closes the retained read-only connection; the next appearance revalidates the file. */
    fun close() {
        store.close()
    }

    private fun performDownloadLocked(): DownloadExecution {
        downloadCancellationRequested = false
        isDownloadInProgress = true
        events.notifyDownloadStateChanged()
        val installed = try {
            payloadInstaller.install(store.notesFile) { downloadCancellationRequested } ==
                PerushimPayloadInstallOutcome.INSTALLED
        } finally {
            isDownloadInProgress = false
            events.notifyDownloadStateChanged()
        }
        if (!installed) {
            store.availability = if (store.removedMarker.isFile) {
                PerushimNotesAvailability.REMOVED_BY_USER
            } else {
                PerushimNotesAvailability.MISSING
            }
            return DownloadExecution(valid = false, operationCompleted = true)
        }
        val valid = store.openAndValidateLocked()
        if (valid) {
            PerushimNotesFiles.deleteIfExists(store.removedMarker)
            store.availability = PerushimNotesAvailability.AVAILABLE
        }
        return DownloadExecution(valid, operationCompleted = true)
    }

    private data class DownloadExecution(
        val valid: Boolean,
        val operationCompleted: Boolean,
    )

    /** File names of the versioned notes payload and its lifecycle markers. */
    companion object {
        /** Versioned notes database file name. */
        const val NOTES_DB_NAME = "sefaria-dump-5784-sivan-4.perushim_notes.sqlite"

        /**
         * Compressed offline development payload asset. The name must not end in
         * `.gz` because the Android asset packaging tool silently decompresses
         * such assets and strips the extension while building the APK, so the
         * gzip stream would never reach the device. The `.gzip` suffix survives
         * packaging; `copyPerushimPayloadAsset` performs the rename.
         */
        const val NOTES_PAYLOAD_ASSET_NAME = "$NOTES_DB_NAME.gzip"

        /** Tombstone file suffix for deliberate user removal. */
        const val REMOVED_MARKER_NAME = "$NOTES_DB_NAME.removed"

        /** Tombstone file suffix for a generation proven incompatible. */
        const val REJECTED_MARKER_NAME = "$NOTES_DB_NAME.rejected"
    }
}
