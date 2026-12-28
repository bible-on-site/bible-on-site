package com.tanah.daily929.dev.search

/**
 * A least-recently-used cache bounded by both entry count and total byte
 * weight — the port of the reference `BoundedLruCache` the note-body cache
 * uses so long commentary notes cannot become a resident copy of the pack.
 * Eviction drops least-recently-used entries until both bounds hold.
 */
class BoundedLruCache<Key, Value>(
    /** Maximum number of resident entries. */
    private val maxEntries: Int,
    /** Maximum total byte weight of resident entries. */
    private val maxBytes: Long,
    /** Byte weight of one entry — the reference measures chars × 2 + 32 for strings. */
    private val weigher: (Value) -> Long,
) {
    private val lock = Any()
    private val entries = object : LinkedHashMap<Key, Value>(INITIAL_CAPACITY, LOAD_FACTOR, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<Key, Value>?): Boolean = false
    }
    private var totalBytes = 0L

    /** Looks up [key], promoting the entry to most-recently-used on hit. */
    fun tryGet(key: Key): Value? = synchronized(lock) {
        entries[key]
    }

    /** Returns the cached value or stores and returns [produce]'s result, evicting to bounds. */
    fun getOrAdd(key: Key, produce: () -> Value): Value = synchronized(lock) {
        val existing = entries[key]
        if (existing != null) {
            return existing
        }
        val value = produce()
        entries[key] = value
        totalBytes += weigher(value)
        evictToBounds()
        value
    }

    /** Drops every entry — generation changes invalidate wholesale. */
    fun clear() = synchronized(lock) {
        entries.clear()
        totalBytes = 0L
    }

    /** Current resident entry count — test instrumentation. */
    val size: Int get() = synchronized(lock) { entries.size }

    /** Current resident byte weight — test instrumentation. */
    val byteWeight: Long get() = synchronized(lock) { totalBytes }

    private fun evictToBounds() {
        val iterator = entries.entries.iterator()
        while (iterator.hasNext() && (entries.size > maxEntries || totalBytes > maxBytes)) {
            val eldest = iterator.next()
            totalBytes -= weigher(eldest.value)
            iterator.remove()
        }
    }

    private companion object {
        private const val INITIAL_CAPACITY = 16
        private const val LOAD_FACTOR = 0.75f
    }
}
