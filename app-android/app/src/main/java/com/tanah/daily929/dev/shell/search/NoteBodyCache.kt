package com.tanah.daily929.dev.shell.search

import kotlin.coroutines.CoroutineContext
import kotlinx.coroutines.ensureActive

internal class NoteBodyCache {
    private data class Identity(val perek: Int, val pasuk: Int, val perush: Int, val index: Int)
    private data class Body(val text: String, val bytes: Int)

    private val entries = LinkedHashMap<Identity, Body>(16, 0.75f, true)
    private var bytes = 0
    private var generation: String? = null

    fun resolve(
        fingerprint: String,
        rows: List<FtsHit>,
        notes: CommentarySearchSource,
        context: CoroutineContext,
    ): Map<Long, String> {
        if (generation != fingerprint) {
            generation = fingerprint
            entries.clear()
            bytes = 0
        }
        val resolved = mutableMapOf<Long, String>()
        val misses = linkedMapOf<Identity, Long>()
        for (row in rows) {
            val key = Identity(row.perek, row.pasuk, row.perush, row.noteIdx)
            val text = row.text ?: entries[key]?.text
            if (text == null) misses[key] = row.rowId else if (text.isNotBlank()) resolved[row.rowId] = text
        }
        for ((perek, identities) in misses.keys.groupBy { it.perek }) {
            context.ensureActive()
            val requested = identities.toSet()
            notes.visitChapter(perek) { note ->
                context.ensureActive()
                val key = Identity(perek, note.pasuk, note.perushId, note.noteIdx)
                if (key in requested) {
                    val body = notes.plainText(note.content)
                    if (body.isNotBlank()) {
                        resolved[checkNotNull(misses[key])] = body
                        store(key, body)
                    }
                }
            }
        }
        return resolved
    }

    private fun store(key: Identity, text: String) {
        val size = maxOf(text.length * 2, text.toByteArray().size)
        if (size > MAX_BYTES) return
        bytes += size - (entries.put(key, Body(text, size))?.bytes ?: 0)
        while (entries.size > MAX_ENTRIES || bytes > MAX_BYTES) {
            val eldest = entries.entries.iterator()
            bytes -= eldest.next().value.bytes
            eldest.remove()
        }
    }

    private companion object {
        const val MAX_ENTRIES = 256
        const val MAX_BYTES = 8 * 1024 * 1024
    }
}
