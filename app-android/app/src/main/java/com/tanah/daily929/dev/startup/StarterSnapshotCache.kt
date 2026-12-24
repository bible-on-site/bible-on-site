package com.tanah.daily929.dev.startup

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/**
 * Offline read side of the starter snapshot cache contract. The cache file is
 * the serialized starter response shape; a cache miss or parse failure simply
 * means no data yet — corrupt caches degrade to cache-miss, never crash. The
 * offline shell consumes the per-perek article counters; both the PascalCase
 * written form and the camelCase wire form are accepted so casing drift can
 * never strand a populated cache. Malformed JSON surfaces as the kotlinx
 * [IllegalArgumentException] family, which is exactly the degradation boundary.
 */
object StarterSnapshotCache {
    /** Cache filename in the app-data directory. */
    const val CACHE_FILE_NAME = "starter_cache.json"

    /** What the offline shell reads from a starter snapshot. */
    data class StarterSnapshot(
        /** Per-perek article counters in perek-id order (929 entries when complete). */
        val perekArticlesCounters: List<Int>,
    ) {
        /** Article count for a 1-based perek id, or null when the snapshot lacks the row. */
        fun articleCount(perekId: Int): Int? = perekArticlesCounters.getOrNull(perekId - 1)
    }

    /**
     * Parses the cache payload tolerantly. Returns null for malformed input,
     * a missing starter object, or a missing counters array — exactly the
     * no-data-yet degradation of the reference cache contract.
     */
    fun parse(jsonText: String): StarterSnapshot? = try {
        val root = Json.parseToJsonElement(jsonText).jsonObject
        val starter = (root["Starter"] ?: root["starter"])?.jsonObject ?: return null
        val countersElement = starter["PerekArticlesCounters"] ?: starter["perekArticlesCounters"] ?: return null
        val counters = countersElement.jsonArray.map { element ->
            element.jsonPrimitive.intOrNull ?: return null
        }
        StarterSnapshot(counters)
    } catch (_: IllegalArgumentException) {
        null
    }
}
