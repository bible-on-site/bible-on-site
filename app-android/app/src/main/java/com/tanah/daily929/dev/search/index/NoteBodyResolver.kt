package com.tanah.daily929.dev.search.index

import com.tanah.daily929.dev.reader.perushim.PerushNoteBlobCodec
import com.tanah.daily929.dev.search.BoundedLruCache
import com.tanah.daily929.dev.search.SearchPlainText

/**
 * Fills slim-layout notes hit bodies: their documents rows carry the note's
 * identity instead of the text, so the body comes back from the compressed
 * perek blob — one blob per perek, shared by all hits landing in it. The text
 * path is identical to the delivered index's own transform: plain-text
 * extraction over the decoded note content. Exact port of the reference
 * `ResolveNoteBodiesAsync`.
 */
class NoteBodyResolver(
    /** Loads compressed blobs per perek — the notes-pack edge. */
    private val loadNoteBlobs: (Set<Int>) -> Map<Int, ByteArray>,
) {
    /**
     * Debounced searches overlap heavily. Cache plaintext hit bodies by exact
     * identity so unchanged prefix/phrase hits skip even the blob read and
     * HTML transform; the byte bound keeps long commentary notes from becoming
     * an unbounded search-resident copy of the pack.
     */
    private val cache = BoundedLruCache<NoteBodyKey, String>(
        maxEntries = 256,
        maxBytes = 8 * 1024 * 1024,
        weigher = { body -> (body.length * 2 + 32).toLong() },
    )

    /** Exact body identity — the generation fold lets entries survive no-op notes operations. */
    private data class NoteBodyKey(
        val generation: String,
        val perekId: Int,
        val pasuk: Int,
        val perushId: Int,
        val noteIdx: Int,
    )

    /**
     * Resolves every hit body in place. An indexed identity missing from the
     * blob means a corrupt pack — those hits stay blank so the caller drops
     * them rather than surfacing an empty result.
     */
    fun resolve(rows: List<SearchIndexHitRow>, generation: String, isCancelled: () -> Boolean) {
        val missesByPerek = mutableMapOf<Int, MutableList<SearchIndexHitRow>>()
        for (row in rows) {
            val key = NoteBodyKey(generation, row.perekId, row.pasukNumber, row.perushId, row.noteIdx)
            val cached = cache.tryGet(key)
            if (cached != null) {
                row.body = cached
            } else {
                missesByPerek.getOrPut(row.perekId) { mutableListOf() }.add(row)
            }
        }
        if (missesByPerek.isEmpty()) {
            return
        }
        if (isCancelled()) {
            throw SearchIndexCancellation
        }
        val blobs = loadNoteBlobs(missesByPerek.keys)
        for ((perekId, perekRows) in missesByPerek) {
            if (isCancelled()) {
                throw SearchIndexCancellation
            }
            val needed = perekRows.map { Triple(it.perushId, it.pasukNumber, it.noteIdx) }.toSet()
            val blob = blobs[perekId]
            // A corrupt blob degrades those hits to blank bodies the caller drops.
            val notes = if (blob == null) {
                emptyList()
            } else {
                try {
                    PerushNoteBlobCodec.decodeSelected(blob) { perushId, pasuk, noteIdx ->
                        Triple(perushId, pasuk, noteIdx) in needed
                    }
                } catch (_: Exception) {
                    emptyList()
                }
            }
            val bodies = mutableMapOf<Triple<Int, Int, Int>, String>()
            for (note in notes) {
                val key = NoteBodyKey(generation, perekId, note.pasuk, note.perushId, note.noteIdx)
                val body = cache.getOrAdd(key) { SearchPlainText.extract(note.content) }
                bodies[Triple(note.perushId, note.pasuk, note.noteIdx)] = body
            }
            for (row in perekRows) {
                row.body = bodies[Triple(row.perushId, row.pasukNumber, row.noteIdx)] ?: ""
            }
        }
    }
}
