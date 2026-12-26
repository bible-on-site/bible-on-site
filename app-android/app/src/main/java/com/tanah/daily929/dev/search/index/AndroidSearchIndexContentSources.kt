package com.tanah.daily929.dev.search.index

import android.content.Context
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.content.PackagedBinarySource
import com.tanah.daily929.dev.reader.perushim.PerushimNotesService
import com.tanah.daily929.dev.reader.perushim.PerushimPayloadInstaller
import java.io.File
import java.io.IOException

/**
 * Android implementation of the content-source edge the index engine
 * consumes. Layout decisions, documented where they diverge from the
 * reference's PAD world:
 *
 * - The delivered index ships as a gzip asset beside the notes payload and
 *   stages into the app-private files directory next to the notes database —
 *   the same relative placement the reference uses.
 * - Staging is lazy: the first search that needs it restores and adopts in
 *   one pass, which is also the cache-eviction recovery path. No download
 *   flow integration is needed because the asset is always in the APK.
 * - The rejection payload identity is the gzip asset's byte length, readable
 *   through `openFd` because the build marks `.gzip` as noCompress.
 */
class AndroidSearchIndexContentSources(
    context: Context,
    /** The notes-pack lifecycle service — availability, blob access, file paths. */
    private val notesService: PerushimNotesService,
    /** Read-only connection factory for content databases. */
    private val readOnlyFactory: SearchIndexConnectionFactory = AndroidSearchIndexConnection.ReadOnlyFactory,
) : SearchIndexContentSources {
    private val applicationContext = context.applicationContext
    private val filesDirectory = applicationContext.filesDir

    /** The catalog snapshot the sefer lookup reads — swapped in by the composition when startup settles. */
    @Volatile
    var catalog: PerekCatalog? = null

    /** The staged-file settlement parking lot — at most one path awaits notes settlement. */
    @Volatile
    private var parkedStagedPath: String? = null

    /** Whether the notes search index lags the pack generation — the settings surface reads this. */
    @Volatile
    var searchIndexStale: Boolean = false
        private set

    private val indexPayloadInstaller = PerushimPayloadInstaller(
        packagedPayloadSource = PackagedBinarySource {
            applicationContext.assets.open(SEARCH_INDEX_PAYLOAD_ASSET_NAME)
        },
        atomicRename = com.tanah.daily929.dev.content.AndroidAtomicFileRename,
    )

    override fun openVersesConnection(): SearchIndexConnection? {
        val file = File(filesDirectory, TANAH_VIEW_FILE_NAME)
        if (!file.isFile) {
            return null
        }
        return try {
            readOnlyFactory.open(file.absolutePath)
        } catch (_: SearchIndexStorageException) {
            null
        }
    }

    override fun seferOf(perekId: Int): Int? = catalog?.getPerek(perekId)?.seferId

    override fun openNotesConnection(): SearchIndexConnection? {
        val file = File(filesDirectory, PerushimNotesService.NOTES_DB_NAME)
        return if (!notesService.isAvailable || !file.isFile) {
            null
        } else {
            try {
                readOnlyFactory.open(file.absolutePath)
            } catch (_: SearchIndexStorageException) {
                null
            }
        }
    }

    override fun notesAvailable(): Boolean = notesService.isAvailable

    override fun peekDeliveredIndexPath(): String? {
        val path = stagedIndexFile.absolutePath
        return if (File(path).isFile) path else null
    }

    override fun restoreDeliveredIndexPath(): String? {
        val destination = stagedIndexFile
        val outcome = indexPayloadInstaller.install(destination) { false }
        return if (outcome == com.tanah.daily929.dev.reader.perushim.PerushimPayloadInstallOutcome.INSTALLED) {
            destination.absolutePath
        } else {
            null
        }
    }

    override fun peekDeliveredIndexSize(): Long? = try {
        // The marker must identify the deliverable packaged payload, not the
        // decompressed staged file: the staged copy is deleted after evaluation,
        // so mixing those sizes would re-copy a rejected payload on every search.
        applicationContext.assets.openFd(SEARCH_INDEX_PAYLOAD_ASSET_NAME).use { it.length }
    } catch (_: IOException) {
        // Compressed entries cannot report a length — the caller restores
        // and evaluates the payload instead.
        null
    }

    override fun markSearchIndexStale(stale: Boolean) {
        searchIndexStale = stale
    }

    override fun parkStagedIndex(stagedPath: String) {
        parkedStagedPath = stagedPath
        settleParkedStaging()
    }

    /**
     * Deletes the parked staged file once notes are settled-unavailable — the
     * composition also calls this when a notes operation completes, mirroring
     * the reference's operation-end settlement.
     */
    fun settleParkedStaging() {
        val parked = parkedStagedPath ?: return
        if (!notesService.isAvailable && notesService.hasLocalNotesFile.not()) {
            parkedStagedPath = null
            SearchIndexAdoption.deleteStagedIndexFile(parked, File(filesDirectory, SEARCH_INDEX_FILE_NAME).absolutePath)
        }
    }

    override fun loadNoteBlobs(perekIds: Set<Int>): Map<Int, ByteArray> = notesService.loadNoteBlobs(perekIds)

    /** The staging destination of a delivered payload — created on demand by the restore path. */
    private val stagedIndexFile: File by lazy { File(filesDirectory, STAGED_INDEX_FILE_NAME) }

    /** Payload/staging file constants of the delivered-index contract. */
    companion object {
        /** The bundled scripture file the verses half indexes. */
        const val TANAH_VIEW_FILE_NAME = "sefaria-dump-5784-sivan-4.tanah_view.sqlite"

        /** The staged delivered-index file name inside the files directory — matches the reference layout. */
        const val STAGED_INDEX_FILE_NAME = "sefaria-dump-5784-sivan-4.hebrew_search.sqlite"

        /** The working index file name in the cache directory — the engine's adoption target. */
        const val SEARCH_INDEX_FILE_NAME = "hebrew-search.sqlite"

        /**
         * Compressed delivered-index asset. The `.gzip` suffix survives APK
         * packaging exactly like the notes payload — a `.gz` name would be
         * silently decompressed and stripped by the asset packaging tool.
         */
        const val SEARCH_INDEX_PAYLOAD_ASSET_NAME = "$STAGED_INDEX_FILE_NAME.gzip"
    }
}
