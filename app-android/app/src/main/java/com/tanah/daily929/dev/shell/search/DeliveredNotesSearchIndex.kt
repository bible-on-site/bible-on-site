package com.tanah.daily929.dev.shell.search

import androidx.sqlite.SQLiteException
import com.tanah.daily929.dev.content.SqliteAccessException
import java.io.File
import java.io.IOException
import java.io.InputStream
import kotlin.coroutines.CoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

internal class DeliveredSearchIndex(val size: Long, val open: () -> InputStream)

internal enum class NotesIndexLayout { SLIM, FAT }

internal class DeliveredNotesSearchIndex(
    private val database: SearchDatabase,
    private val cache: File,
    private val marker: File,
    private val verseGate: Mutex,
) {
    private val invalidMarker = File(marker.path + ".rejected")

    suspend fun ensure(
        fingerprint: String,
        delivery: DeliveredSearchIndex?,
        context: CoroutineContext,
    ): NotesIndexLayout? {
        val current = readLayout(cache, fingerprint)
        if (delivery == null || current == NotesIndexLayout.SLIM) return current
        val signature = "$fingerprint|${delivery.size}"
        val alreadyRejected = invalidMarker.isFile && invalidMarker.readText() == signature
        val alreadyCurrent = current == NotesIndexLayout.FAT && marker.isFile && marker.readText() == signature
        val stage = File(cache.path + ".delivered")
        return if (alreadyRejected || alreadyCurrent) current else try {
            stageDelivery(delivery, stage, context)
            val proposed = if (stage.length() == delivery.size) readLayout(stage, fingerprint) else null
            publish(stage, current, proposed, signature)
        } finally {
            stage.delete()
        }
    }

    private suspend fun publish(
        stage: File,
        current: NotesIndexLayout?,
        proposed: NotesIndexLayout?,
        signature: String,
    ): NotesIndexLayout? {
        if (proposed == null || current == proposed) {
            val rejection = if (proposed == null) invalidMarker else marker
            rejection.writeText(signature)
            return current
        }
        verseGate.withLock {
            val moved = stage.renameTo(cache) || (cache.exists() && cache.delete() && stage.renameTo(cache))
            if (!moved) throw IOException("Could not adopt commentary search index")
        }
        if (proposed == NotesIndexLayout.SLIM) marker.delete()
        return proposed
    }

    private fun readLayout(file: File, expected: String): NotesIndexLayout? {
        if (!file.isFile) return null
        return try {
            database.open(file, true).use { db ->
                if (db.fingerprint(SearchTable.NOTES) != expected) null else db.validateNotesLayout()
            }
        } catch (_: SQLiteException) {
            null
        } catch (_: SqliteAccessException) {
            null
        }
    }
}

private fun stageDelivery(delivery: DeliveredSearchIndex, stage: File, context: CoroutineContext) {
    delivery.open().use { input ->
        stage.outputStream().use { output ->
            val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
            var read = input.read(buffer)
            while (read >= 0) {
                context.ensureActive()
                output.write(buffer, 0, read)
                read = input.read(buffer)
            }
        }
    }
}

private fun SearchConnection.validateNotesLayout(): NotesIndexLayout? {
    val columns = rows("PRAGMA table_info(notes_documents)") { it.getText(1)?.lowercase() }.toSet()
    val layout = when {
        "text" in columns -> NotesIndexLayout.FAT
        "noteidx" in columns -> NotesIndexLayout.SLIM
        else -> null
    }
    val term = rows("SELECT term FROM notes_vocab LIMIT 1") { it.getText(0) }.firstOrNull()
    val validColumns = columns.containsAll(listOf("rowid", "perekid", "pasuknum", "perushid", "seferid"))
    if (layout == null || term == null || !validColumns) return null
    return layout.takeIf {
        FtsContentQuery(listOf(term), kotlin.coroutines.EmptyCoroutineContext)
            .find(this, SearchTable.NOTES, 1, slim = layout == NotesIndexLayout.SLIM).isNotEmpty()
    }
}
