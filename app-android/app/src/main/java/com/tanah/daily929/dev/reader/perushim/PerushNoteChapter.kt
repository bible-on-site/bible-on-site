package com.tanah.daily929.dev.reader.perushim

import java.util.concurrent.atomic.AtomicInteger

/**
 * One compressed chapter of commentary notes. Construction performs one
 * streaming identity scan and retains compressed bytes only. The first
 * realized note splits those bytes into self-contained pasuk chunks and
 * releases the whole-perek blob; decoded strings then live in a small LRU
 * covering roughly two reader viewports instead of the whole chapter.
 */
class PerushNoteChapter(
    compressedBlob: ByteArray,
) {
    @Volatile
    private var blob: ByteArray? = compressedBlob.copyOf()

    private val pasukChunks = newPasukChunks()

    private val cacheLock = Any()
    private val pasukCache = object : LinkedHashMap<Int, PasukSlice>(
        LINKED_CACHE_INITIAL_CAPACITY,
        LINKED_CACHE_LOAD_FACTOR,
        true,
    ) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<Int, PasukSlice>?): Boolean =
            size > PASUK_CACHE_CAPACITY
    }
    private val perushIdsByPasuk: Map<Int, List<Int>>
    private val fullScanCount = AtomicInteger(0)
    private val pasukDecodeScanCount = AtomicInteger(0)

    /** Sorted distinct perush ids with at least one note in this chapter. */
    val perushIds: List<Int>

    /** Whole-blob decompress passes; bounded by chapter lifetime, not scroll distance. */
    val fullScans: Int
        get() = fullScanCount.get()

    /** Per-pasuk chunk inflations used by diagnostics and memory-regression tests. */
    val decodeScans: Int
        get() = pasukDecodeScanCount.get()

    init {
        val headers = PerushNoteBlobCodec.readHeaders(checkNotNull(blob))
        perushIdsByPasuk = headers
            .groupBy { it.pasuk }
            .mapValues { (_, pasukHeaders) -> pasukHeaders.map { it.perushId }.distinct() }
        perushIds = headers.map { it.perushId }.distinct().sorted()
        fullScanCount.incrementAndGet()
    }

    /** True when [perushId] has at least one note under [pasukNum]. */
    fun hasNotes(pasukNum: Int, perushId: Int): Boolean =
        perushIdsByPasuk[pasukNum]?.contains(perushId) == true

    /** Note contents of one `(pasuk, perush)` block in strict note-index order. */
    fun notesFor(pasukNum: Int, perushId: Int): List<String> =
        noteRecordsFor(pasukNum, perushId).map { it.content }

    /** Complete note rows of one block — content plus the canonical note indexes exact search identity needs. */
    fun noteRecordsFor(pasukNum: Int, perushId: Int): List<PerushNoteRecord> {
        val chunks = pasukChunks
        val slice = synchronized(cacheLock) {
            pasukCache[pasukNum] ?: PasukSlice(
                lazy(LazyThreadSafetyMode.SYNCHRONIZED) { decodePasuk(chunks, pasukNum) },
            ).also { pasukCache[pasukNum] = it }
        }
        val notes = try {
            slice.notes.value
        } catch (failure: InvalidPerushNoteBlobException) {
            // Kotlin Lazy retries a faulted initializer. Evicting the pasuk
            // slice also prevents one failed inflation from occupying the
            // bounded LRU forever while other rows scroll in.
            synchronized(cacheLock) {
                if (pasukCache[pasukNum] === slice) {
                    pasukCache.remove(pasukNum)
                }
            }
            throw failure
        }
        return notes[perushId].orEmpty()
    }

    /**
     * Creates display rows in [perushim] catalog order. [selectedIds] null is
     * the focused-pasuk all-commentary query; otherwise only checked ids render.
     */
    fun displaysForPasuk(
        pasukNum: Int,
        perushim: List<Perush>,
        selectedIds: Set<Int>?,
    ): List<PerushNoteDisplay> = perushim
        .filter { selectedIds == null || it.id in selectedIds }
        .filter { hasNotes(pasukNum, it.id) }
        .map { perush ->
            PerushNoteDisplay(
                perushName = perush.name,
                perushId = perush.id,
                contentLoader = { noteRecordsFor(pasukNum, perush.id) },
            )
        }

    private fun newPasukChunks(): Lazy<Map<Int, ByteArray>> = lazy(LazyThreadSafetyMode.SYNCHRONIZED) {
        val compressed = blob ?: throw InvalidPerushNoteBlobException("PNB1 chapter bytes were already released")
        val chunks = PerushNoteBlobCodec.splitByPasuk(compressed)
        blob = null
        fullScanCount.incrementAndGet()
        chunks
    }

    private fun decodePasuk(chunks: Lazy<Map<Int, ByteArray>>, pasukNum: Int): Map<Int, List<PerushNoteRecord>> {
        val chunk = chunks.value[pasukNum] ?: return emptyMap()
        val grouped = PerushNoteBlobCodec.decode(chunk)
            .groupBy { it.perushId }
            .mapValues { (_, notes) -> notes.sortedBy { it.noteIdx } }
        pasukDecodeScanCount.incrementAndGet()
        return grouped
    }

    private class PasukSlice(
        val notes: Lazy<Map<Int, List<PerushNoteRecord>>>,
    )

    private companion object {
        private const val PASUK_CACHE_CAPACITY = 24
        private const val LINKED_CACHE_INITIAL_CAPACITY = 16
        private const val LINKED_CACHE_LOAD_FACTOR = 0.75f
    }
}
