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

    /** One cached author row — the author-search haystack survives offline exactly like the counters. */
    data class CachedAuthor(
        /** Canonical author id. */
        val id: Int,
        /** Display name — the primary scoring target. */
        val name: String,
        /** Bio/details text the snippet highlights. */
        val details: String,
    )

    /** What the offline shell reads from a starter snapshot. */
    data class StarterSnapshot(
        /** Per-perek article counters in perek-id order (929 entries when complete). */
        val perekArticlesCounters: List<Int>,
        /** Author rows — empty for caches written before the author extension. */
        val authors: List<CachedAuthor> = emptyList(),
    ) {
        /** Article count for a 1-based perek id, or null when the snapshot lacks the row. */
        fun articleCount(perekId: Int): Int? = perekArticlesCounters.getOrNull(perekId - 1)
    }

    /**
     * Parses the cache payload tolerantly. Returns null for malformed input,
     * a missing starter object, or a missing counters array — exactly the
     * no-data-yet degradation of the reference cache contract. Author rows
     * degrade independently: a malformed row drops out without voiding the
     * counters.
     */
    fun parse(jsonText: String): StarterSnapshot? = try {
        val root = Json.parseToJsonElement(jsonText).jsonObject
        val starter = (root["Starter"] ?: root["starter"])?.jsonObject ?: return null
        val countersElement = starter["PerekArticlesCounters"] ?: starter["perekArticlesCounters"] ?: return null
        val counters = countersElement.jsonArray.map { element ->
            element.jsonPrimitive.intOrNull ?: return null
        }
        val authorsElement = starter["Authors"] ?: starter["authors"]
        val authors = authorsElement?.jsonArray.orEmpty().mapNotNull { parseAuthorRow(it) }
        StarterSnapshot(counters, authors)
    } catch (_: IllegalArgumentException) {
        null
    }

    /**
     * One author row, tolerantly — a malformed row or missing identity drops
     * out without voiding the rest of the cache. PascalCase and camelCase are
     * both accepted exactly like the counters.
     */
    private fun parseAuthorRow(element: kotlinx.serialization.json.JsonElement): CachedAuthor? {
        val row = runCatching { element.jsonObject }.getOrNull()
        val id = (row?.get("Id") ?: row?.get("id"))?.jsonPrimitive?.intOrNull
        val name = (row?.get("Name") ?: row?.get("name"))?.jsonPrimitive?.content
        val details = (row?.get("Details") ?: row?.get("details"))?.jsonPrimitive?.content ?: ""
        return if (id != null && name != null) CachedAuthor(id, name, details) else null
    }

    /**
     * Renders the cache payload for [snapshot] in the PascalCase written form
     * — the write side of the round-trip the lazy author prefetch persists.
     */
    fun render(snapshot: StarterSnapshot): String {
        val authors = kotlinx.serialization.json.JsonArray(
            snapshot.authors.map { author ->
                kotlinx.serialization.json.JsonObject(
                    mapOf(
                        "Id" to kotlinx.serialization.json.JsonPrimitive(author.id),
                        "Name" to kotlinx.serialization.json.JsonPrimitive(author.name),
                        "Details" to kotlinx.serialization.json.JsonPrimitive(author.details),
                    ),
                )
            },
        )
        val counters = kotlinx.serialization.json.JsonArray(
            snapshot.perekArticlesCounters.map { kotlinx.serialization.json.JsonPrimitive(it) },
        )
        return kotlinx.serialization.json.JsonObject(
            mapOf(
                "Starter" to kotlinx.serialization.json.JsonObject(
                    mapOf(
                        "PerekArticlesCounters" to counters,
                        "Authors" to authors,
                    ),
                ),
            ),
        ).toString()
    }
}
