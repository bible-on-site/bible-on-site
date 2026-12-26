package com.tanah.daily929.dev.reader.perushim

import com.tanah.daily929.dev.content.SqliteAccessException
import com.tanah.daily929.dev.content.SqliteDatabase
import com.tanah.daily929.dev.content.SqliteDatabaseFactory
import java.io.File
import java.io.IOException
import java.util.concurrent.locks.ReentrantLock

/** File and connection state of the notes pack, guarded by one operation lock. */
internal class PerushimNotesStore(
    val notesFile: File,
    val removedMarker: File,
    val rejectedMarker: File,
    private val databaseFactory: SqliteDatabaseFactory,
    private val catalogService: PerushimCatalogService,
) {
    private val operationLock = ReentrantLock()

    @Volatile
    internal var connection: SqliteDatabase? = null

    @Volatile
    internal var availability = PerushimNotesAvailability.NOT_DETERMINED

    @Volatile
    internal var validationStatus = "Notes database unavailable"

    /** Runs [block] under the pack lifecycle/query lock. */
    fun <T> withLock(block: () -> T): T {
        operationLock.lock()
        try {
            return block()
        } finally {
            operationLock.unlock()
        }
    }

    /** Re-probes tombstone/file/connection state; callers must hold the lock. */
    fun refreshAvailabilityLocked(): PerushimNotesAvailability {
        PerushimNotesFiles.sweepStaleTempFiles(notesFile)
        val result = when {
            removedMarker.isFile -> {
                closeConnectionLocked()
                PerushimNotesFiles.deleteNotesFiles(notesFile)
                validationStatus = "Removed by user"
                PerushimNotesAvailability.REMOVED_BY_USER
            }
            !notesFile.isFile -> {
                closeConnectionLocked()
                PerushimNotesAvailability.MISSING
            }
            connection != null -> PerushimNotesAvailability.AVAILABLE
            else -> if (openAndValidateLocked()) {
                PerushimNotesAvailability.AVAILABLE
            } else {
                PerushimNotesAvailability.MISSING
            }
        }
        availability = result
        return result
    }

    /** Validates an already present file before deciding whether an explicit install is necessary. */
    fun validateExistingForDownloadLocked(): Boolean? {
        var result: Boolean? = null
        if (notesFile.isFile && openAndValidateLocked()) {
            PerushimNotesFiles.deleteIfExists(removedMarker)
            availability = PerushimNotesAvailability.AVAILABLE
            result = true
        }
        return result
    }

    /** Opens and validates the local database, rejecting corrupt/incompatible bytes all-or-nothing. */
    fun openAndValidateLocked(): Boolean {
        closeConnectionLocked()
        val opened = openDatabaseOrReject()
        var valid = false
        if (opened != null) {
            val metadata = readMetadataOrReject(opened)
            if (metadata != null) {
                valid = validateMetadata(opened, metadata)
            }
        }
        return valid
    }

    /** Closes the retained read-only handle; callers must hold the lock. */
    fun closeConnectionLocked() {
        connection?.close()
        connection = null
    }

    /** Closes the handle and resets availability according to whether bytes remain. */
    fun close() {
        withLock {
            closeConnectionLocked()
            availability = if (notesFile.isFile) {
                PerushimNotesAvailability.NOT_DETERMINED
            } else {
                PerushimNotesAvailability.MISSING
            }
        }
    }

    private fun openDatabaseOrReject(): SqliteDatabase? = try {
        databaseFactory.openReadOnly(notesFile)
    } catch (ex: SqliteAccessException) {
        validationStatus = "Validation error: ${ex.message ?: ex.javaClass.simpleName}"
        rejectNotesLocked(generationDefect = false, metadata = emptyMap())
        null
    }

    private fun readMetadataOrReject(database: SqliteDatabase): Map<String, String>? = try {
        database.query(
            "SELECT key, value FROM _metadata",
        ) { row ->
            row.string("key") to row.string("value")
        }.mapNotNull { (key, value) ->
            if (key != null && value != null) key to value else null
        }.toMap()
    } catch (ex: SqliteAccessException) {
        database.close()
        validationStatus = "Validation error: ${ex.message ?: ex.javaClass.simpleName}"
        rejectNotesLocked(generationDefect = false, metadata = emptyMap())
        null
    }

    private fun validateMetadata(database: SqliteDatabase, metadata: Map<String, String>): Boolean {
        val catalogReady = catalogService.initialize()
        val compatibility = PerushimNotesCompatibilityValidator.validate(
            metadata = metadata,
            catalogPerushim = if (catalogReady) catalogService.allPerushim() else null,
            catalogBuildTimestamp = catalogService.buildTimestamp(),
        )
        validationStatus = compatibility.status
        return if (compatibility.compatible) {
            connection = database
            PerushimNotesFiles.deleteIfExists(rejectedMarker)
            true
        } else {
            database.close()
            rejectNotesLocked(compatibility.generationDefect, metadata)
            false
        }
    }

    private fun rejectNotesLocked(generationDefect: Boolean, metadata: Map<String, String>) {
        closeConnectionLocked()
        val rejectedTimestamp = metadata["build_timestamp"] ?: "0"
        PerushimNotesFiles.deleteNotesFiles(notesFile)
        if (generationDefect) {
            try {
                rejectedMarker.writeText(rejectedTimestamp, Charsets.UTF_8)
            } catch (ex: IOException) {
                val failure = ex.message ?: ex.javaClass.simpleName
                validationStatus += "; rejected-generation marker write failed: $failure"
            }
        }
    }
}

/** Small file operations shared by the notes lifecycle without owning pack state. */
internal object PerushimNotesFiles {
    /** Removes interrupted staging and SQLite sidecars before every availability probe. */
    fun sweepStaleTempFiles(notesFile: File) {
        deleteIfExists(File(notesFile.path + PerushimPayloadInstaller.STAGED_SUFFIX))
        deleteIfExists(File(notesFile.path + "-wal"))
        deleteIfExists(File(notesFile.path + "-shm"))
    }

    /** Deletes the payload and its SQLite sidecars. */
    fun deleteNotesFiles(notesFile: File) {
        deleteIfExists(notesFile)
        deleteIfExists(File(notesFile.path + "-wal"))
        deleteIfExists(File(notesFile.path + "-shm"))
    }

    /** Best-effort deletion used only after the authoritative validation decision has been made. */
    fun deleteIfExists(file: File) {
        if (file.exists() && !file.delete()) {
            file.deleteOnExit()
        }
    }
}
