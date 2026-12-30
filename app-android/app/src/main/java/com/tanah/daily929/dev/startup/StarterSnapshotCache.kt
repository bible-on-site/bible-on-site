package com.tanah.daily929.dev.startup

import com.tanah.daily929.dev.network.GetStarterOperation
import com.tanah.daily929.dev.network.GraphQLJson
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/**
 * Offline read side of the starter snapshot cache contract. The cache file is
 * the serialized starter response shape; a cache miss or parse failure simply
 * means no data yet — corrupt caches degrade to cache-miss, never crash. The
 * offline shell consumes the per-perek article counters and author rows; both
 * the PascalCase written form and the camelCase wire form are accepted so
 * casing drift can never strand a populated cache. Malformed JSON surfaces as
 * the kotlinx [IllegalArgumentException] family, which is exactly the
 * degradation boundary.
 */
object StarterSnapshotCache {
    /** Cache filename in the app-data directory. */
    const val CACHE_FILE_NAME = "starter_cache.json"

    private const val STARTER_PASCAL_KEY = "Starter"
    private const val STARTER_CAMEL_KEY = "starter"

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
        /** Typed full starter content when the cache carries the current response shape. */
        val content: GetStarterOperation.StarterSnapshot? = null,
        /** Whether the cache includes the generation of starter payload the live API currently serves. */
        val currentGeneration: Boolean = false,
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
        val starter = (root[STARTER_PASCAL_KEY] ?: root[STARTER_CAMEL_KEY])?.jsonObject ?: return null
        val countersElement = starter["PerekArticlesCounters"] ?: starter["perekArticlesCounters"] ?: return null
        val counters = countersElement.jsonArray.map { element ->
            element.jsonPrimitive.intOrNull ?: return null
        }
        val normalized = normalize(starter).jsonObject
        val content = readContent(normalized)
        val explicitAuthors = (starter["Authors"] ?: starter["authors"])
            ?.jsonArray.orEmpty()
            .mapNotNull(::parseAuthorRow)
        val authors = explicitAuthors.ifEmpty {
            content?.authors.orEmpty().map { author -> CachedAuthor(author.id, author.name, author.details) }
        }
        StarterSnapshot(
            perekArticlesCounters = counters,
            content = content,
            currentGeneration = normalized["perekIllustrations"] is JsonArray,
            authors = authors,
        )
    } catch (_: IllegalArgumentException) {
        null
    }

    private fun readContent(normalized: JsonObject): GetStarterOperation.StarterSnapshot? = try {
        val fields = normalized.toMutableMap()
        for (key in listOf("articleHebrewDateOverrides", "perekIllustrations")) {
            if (fields[key] == null || fields[key] == JsonNull) fields[key] = JsonArray(emptyList())
        }
        val serializer = GetStarterOperation.StarterSnapshot.serializer()
        GraphQLJson.format.decodeFromJsonElement(serializer, JsonObject(fields))
    } catch (_: IllegalArgumentException) {
        null
    }

    private fun normalize(value: JsonElement): JsonElement = when (value) {
        is JsonObject -> JsonObject(
            buildMap {
                value.forEach { (key, child) ->
                    val name = key.replaceFirstChar { it.lowercaseChar() }
                    if (child != JsonNull || name != "coveringSources") put(name, normalize(child))
                }
            },
        )
        is JsonArray -> JsonArray(value.map(::normalize))
        else -> value
    }

    /**
     * One author row, tolerantly — a malformed row or missing identity drops
     * out without voiding the rest of the cache. PascalCase and camelCase are
     * both accepted exactly like the counters.
     */
    private fun parseAuthorRow(element: JsonElement): CachedAuthor? {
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
        val authors = JsonArray(
            snapshot.authors.map { author ->
                JsonObject(
                    mapOf(
                        "Id" to JsonPrimitive(author.id),
                        "Name" to JsonPrimitive(author.name),
                        "Details" to JsonPrimitive(author.details),
                    ),
                )
            },
        )
        val counters = JsonArray(
            snapshot.perekArticlesCounters.map { JsonPrimitive(it) },
        )
        return JsonObject(
            mapOf(
                STARTER_PASCAL_KEY to JsonObject(
                    mapOf(
                        "PerekArticlesCounters" to counters,
                        "Authors" to authors,
                    ),
                ),
            ),
        ).toString()
    }

    /**
     * Renders refreshed counter/author fields without discarding starter payload
     * sections this slice does not consume yet. The cache is shared durable
     * state: a lazy search prefetch must never erase articles, revision, or
     * future additive fields already written by a fuller sync implementation.
     */
    fun renderPreservingUnknownFields(existingPayload: String?, snapshot: StarterSnapshot): String {
        val refreshed = render(snapshot)
        val existingRoot = existingPayload
            ?.takeIf { it.isNotBlank() }
            ?.let { payload -> runCatching { Json.parseToJsonElement(payload).jsonObject }.getOrNull() }
        if (existingRoot == null) {
            return refreshed
        }
        val refreshedRoot = Json.parseToJsonElement(refreshed).jsonObject
        val refreshedStarter = refreshedRoot.getValue(STARTER_PASCAL_KEY).jsonObject

        val rootKey = when {
            existingRoot.containsKey(STARTER_PASCAL_KEY) -> STARTER_PASCAL_KEY
            existingRoot.containsKey(STARTER_CAMEL_KEY) -> STARTER_CAMEL_KEY
            else -> STARTER_PASCAL_KEY
        }
        val existingStarter = (existingRoot[rootKey] as? JsonObject) ?: JsonObject(emptyMap())
        val starterFields = existingStarter.toMutableMap()
        for ((pascalKey, value) in refreshedStarter) {
            starterFields[wireKey(pascalKey, existingStarter)] = value
        }
        val rootFields = existingRoot.toMutableMap()
        rootFields[rootKey] = JsonObject(starterFields)
        return JsonObject(rootFields).toString()
    }

    /** Chooses the casing already present in an existing cache, defaulting to the written PascalCase form. */
    private fun wireKey(pascalKey: String, existing: JsonObject): String {
        val camelKey = pascalKey.replaceFirstChar { it.lowercaseChar() }
        return when {
            existing.containsKey(pascalKey) -> pascalKey
            existing.containsKey(camelKey) -> camelKey
            existing.keys.any { it.firstOrNull()?.isLowerCase() == true } -> camelKey
            else -> pascalKey
        }
    }
}
