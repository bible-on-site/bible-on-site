package com.tanah.daily929.dev.search.index

import java.io.File

/** Configurable fake of the content-source edge the engine consumes. */
internal class FakeSearchIndexContentSources(
    private val directory: File,
) : SearchIndexContentSources {
    /** Path of the verses fixture database, or null to simulate unavailability. */
    var versesPath: String? = null

    /** Path of the notes fixture database, or null to simulate a missing pack. */
    var notesPath: String? = null

    /** Whether the notes pack reports available. */
    var notesAvailable = false

    /** Path of the staged delivered index, or null. */
    var stagedPath: String? = null

    /** Payload bytes the restore step materializes — copy source for [restoreDeliveredIndexPath]. */
    var restoreSourcePath: String? = null

    /** Byte size the rejection probe reports. */
    var deliveredSize: Long? = null

    /** Number of payload restore materializations. */
    var restoreCount = 0
        private set

    /** Sefer ids per perek. */
    var seferMap: Map<Int, Int> = emptyMap()

    /** Blob bytes per perek for slim body resolution. */
    var blobs: Map<Int, ByteArray> = emptyMap()

    /** Exact perek-id sets the slim body resolver requested, in order. */
    val blobBatchRequests = mutableListOf<Set<Int>>()

    /** Stale flags the engine recorded, in order. */
    val staleMarks = mutableListOf<Boolean>()

    /** Staged paths parked for later settlement, in order. */
    val parkedPaths = mutableListOf<String>()

    override fun openVersesConnection(): SearchIndexConnection? =
        versesPath?.let { JdbcSearchIndexConnection.Factory.open(it) }

    override fun seferOf(perekId: Int): Int? = seferMap[perekId]

    override fun openNotesConnection(): SearchIndexConnection? =
        notesPath?.let { JdbcSearchIndexConnection.Factory.open(it) }

    override fun notesAvailable(): Boolean = notesAvailable

    override fun peekDeliveredIndexPath(): String? = stagedPath?.takeIf { File(it).isFile }

    override fun restoreDeliveredIndexPath(): String? {
        val source = restoreSourcePath?.takeIf { File(it).isFile } ?: return null
        restoreCount += 1
        val target = File(directory, "restored-delivered.sqlite")
        File(source).copyTo(target, overwrite = true)
        stagedPath = target.absolutePath
        return target.absolutePath
    }

    override fun peekDeliveredIndexSize(): Long? = deliveredSize

    override fun markSearchIndexStale(stale: Boolean) {
        staleMarks += stale
    }

    override fun parkStagedIndex(stagedPath: String) {
        parkedPaths += stagedPath
    }

    override fun loadNoteBlobs(perekIds: Set<Int>): Map<Int, ByteArray> {
        blobBatchRequests += perekIds.toSet()
        return blobs.filterKeys { it in perekIds }
    }
}
