package com.tanah.daily929.dev.search.index

import com.tanah.daily929.dev.search.SearchText
import java.io.File
import java.io.IOException

/**
 * Adoption of the pipeline-built delivered index — the exact port of the
 * reference adoption contract: whole-file atomic rename when the notes
 * fingerprint matches, verses-only table copy through ATTACH otherwise, and
 * the rejection marker that keeps a same-size fat payload from being
 * re-staged forever.
 */
object SearchIndexAdoption {
    /** Reads the notes fingerprint of [deliveredPath] plus its layout without disturbing the working index. */
    fun sniffDelivered(
        connectionFactory: SearchIndexConnectionFactory,
        deliveredPath: String,
    ): DeliveredSniff? {
        var connection: SearchIndexConnection? = null
        return try {
            connection = connectionFactory.open(deliveredPath)
            val fingerprint = SearchIndexSchema.storedFingerprint(connection, SearchIndexSchema.TABLE_NOTES)
            DeliveredSniff(
                fingerprint = fingerprint,
                carriesText = SearchIndexSchema.notesDocumentsCarryText(connection),
            )
        } catch (_: SearchIndexStorageException) {
            // An unreadable delivery cannot trigger a full-corpus import on the device.
            null
        } finally {
            connection?.close()
        }
    }

    /**
     * Adopts only the verses tables out of the staged delivered index when its
     * verses fingerprint matches the installed tanah generation. Documents
     * hold the plain text; the FTS rows index its normalized form — rebuilt
     * here by re-normalizing, exactly like the reference, because the FTS
     * shadow rows cannot copy as plain tables and the transform is
     * deterministic across the pipeline and this port.
     */
    fun adoptVersesFromStaged(
        index: SearchIndexConnection,
        stagedPath: String,
        indexPath: String,
        expectedFingerprint: String,
    ): Boolean {
        if (stagedPath == indexPath) {
            return false
        }
        return try {
            index.execute("ATTACH DATABASE ? AS staged", listOf(stagedPath))
            try {
                val stagedFingerprint = index.scalarText(
                    "SELECT fingerprint FROM staged.search_metadata WHERE name = '${SearchIndexSchema.TABLE_VERSES}'",
                )
                val matching = stagedFingerprint == expectedFingerprint
                if (matching) {
                    val docs = index.queryRows(
                        "SELECT rowid AS RowId, Text FROM staged.verses_documents ORDER BY rowid",
                    )
                    adoptVersesRows(index, docs, expectedFingerprint)
                }
                matching
            } finally {
                index.execute("DETACH DATABASE staged")
            }
        } catch (_: SearchIndexStorageException) {
            // A missing, unreadable or corrupt staged file means the regular build path runs.
            false
        }
    }

    private fun adoptVersesRows(
        index: SearchIndexConnection,
        docs: List<Map<String, Any?>>,
        fingerprint: String,
    ) {
        VersesIndexBuilder.runImportTransaction(index) {
            SearchIndexSchema.resetIndexTable(index, SearchIndexSchema.TABLE_VERSES)
            index.execute(
                "INSERT INTO main.verses_documents (rowid, Text, PerekId, PasukNum, PerushId, SeferId) " +
                    "SELECT rowid, Text, PerekId, PasukNum, PerushId, SeferId FROM staged.verses_documents",
            )
            for (doc in docs) {
                val rowId = (doc["RowId"] as? Number)?.toLong()
                val text = doc["Text"] as? String
                if (rowId != null && text != null) {
                    index.execute(
                        "INSERT INTO main.${SearchIndexSchema.TABLE_VERSES} (rowid, Text) VALUES (?, ?)",
                        listOf(rowId, SearchText.normalize(text)),
                    )
                }
            }
            SearchIndexSchema.publishIndexTable(index, SearchIndexSchema.TABLE_VERSES, fingerprint)
        }
    }

    /**
     * Whole-file adoption: closes [closeWorking], replaces the working index
     * file by atomic rename and reopens through [reopenWorking]. Returns the
     * reopened connection, or null when the move failed.
     */
    fun swapWorkingIndex(
        deliveredPath: String,
        indexPath: String,
        closeWorking: () -> Unit,
        reopenWorking: () -> SearchIndexConnection,
    ): SearchIndexConnection? {
        closeWorking()
        return if (atomicMove(File(deliveredPath), File(indexPath))) {
            reopenWorking()
        } else {
            null
        }
    }

    /**
     * Atomic same-filesystem replace — through a cache-local temporary
     * destination exactly like the reference `AtomicFile.Move`.
     */
    internal fun atomicMove(source: File, destination: File): Boolean {
        val temporary = File(destination.parentFile, destination.name + "." + System.nanoTime() + ".tmp")
        return try {
            val cleared = !temporary.exists() || temporary.delete()
            val staged = cleared && source.renameTo(temporary)
            val replaced = staged && (!destination.exists() || destination.delete())
            if (staged && !replaced) {
                temporary.renameTo(source)
            }
            staged && replaced && temporary.renameTo(destination)
        } catch (_: SecurityException) {
            false
        }
    }

    /** Deletes a spent staged file with its WAL sidecars, never the working index itself. */
    fun deleteStagedIndexFile(stagedPath: String, indexPath: String) {
        if (stagedPath == indexPath) {
            return
        }
        for (suffix in listOf("", "-wal", "-shm")) {
            try {
                File(stagedPath + suffix).delete()
            } catch (ex: SecurityException) {
                System.err.println("Failed to delete unadoptable staged search index: ${ex.message}")
            }
        }
    }

    /** The rejection-marker path of a working index — fingerprint|size of an already-rejected fat payload. */
    fun rejectedMarkerPath(indexPath: String): String = "$indexPath.delivered-fat"

    /** Whether the exact payload identified by [size] was already rejected as the same fat layout. */
    fun isRejectedDelivery(indexPath: String, expectedFingerprint: String, size: Long?): Boolean {
        val marker = try {
            File(rejectedMarkerPath(indexPath)).readText()
        } catch (_: IOException) {
            null
        } catch (_: SecurityException) {
            null
        }
        val parts = marker?.trim()?.split('|').orEmpty()
        return size != null && parts.size == 2 && parts[0] == expectedFingerprint && parts[1].toLongOrNull() == size
    }

    /** Records the rejection of the exact payload so it is never restored again. */
    fun rememberRejectedDelivery(indexPath: String, fingerprint: String, size: Long) {
        try {
            File(rejectedMarkerPath(indexPath)).writeText("$fingerprint|$size")
        } catch (ex: IOException) {
            System.err.println("Failed to record the rejected delivered search index: ${ex.message}")
        } catch (ex: SecurityException) {
            System.err.println("Failed to record the rejected delivered search index: ${ex.message}")
        }
    }

    /** Drops the rejection marker when a slim payload adopted successfully. */
    fun forgetRejectedDelivery(indexPath: String) {
        try {
            File(rejectedMarkerPath(indexPath)).delete()
        } catch (ex: SecurityException) {
            System.err.println("Failed to remove the rejected delivered-index marker: ${ex.message}")
        }
    }
}

/** Fingerprint and layout of one staged delivered index file. */
class DeliveredSniff(
    /** The stored notes generation fingerprint, or null when the file never completed a notes build. */
    val fingerprint: String?,
    /** Whether `notes_documents` still stores note text — the legacy fat layout. */
    val carriesText: Boolean,
)

/** SQLite failure at the search-index edge — typed so degradation never masks programming errors. */
class SearchIndexStorageException(message: String, cause: Throwable) : RuntimeException(message, cause)
