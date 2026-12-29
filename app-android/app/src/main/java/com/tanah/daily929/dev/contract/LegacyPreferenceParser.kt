package com.tanah.daily929.dev.contract

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * Deterministic readers for the durable MAUI preference shapes. These functions
 * only decode the documented formats; they do not read Android SharedPreferences
 * or migrate state by themselves.
 */
object LegacyPreferenceParser {
    const val BOOKMARKED_PERAKIM_KEY = "bookmarkedPerakim"
    const val BOOKMARKED_PEREK_NAMES_KEY = "bookmarkedPerekNames"

    private val JSON_INTEGER_TOKEN = Regex("-?(0|[1-9][0-9]*)")

    /**
     * Reads the legacy JSON integer-array bookmark shape. MAUI treats missing,
     * `null`, malformed, wrong-typed, or corrupt values as an empty set; the
     * underlying preference write is never partially salvaged.
     */
    fun parseBookmarkedPerakim(raw: String?): Set<Int> = decodeBookmarkedPerakim(raw).orEmpty()

    /** Like [parseBookmarkedPerakim], but null marks a corrupt value so callers can report the reset. */
    fun decodeBookmarkedPerakim(raw: String?): Set<Int>? {
        if (raw.isNullOrEmpty()) {
            return emptySet()
        }
        return try {
            val element = Json.parseToJsonElement(raw)
            if (element is JsonNull) {
                emptySet()
            } else {
                decodeBookmarkArray(element)
            }
        } catch (_: IllegalArgumentException) {
            null
        }
    }

    /**
     * Reads and canonicalizes custom bookmark names: trim names, discard blank
     * entries, and discard entries whose perek is not bookmarked. Corrupt or
     * wrong-typed JSON loses only the labels, never the bookmark ids.
     */
    fun parseBookmarkedPerekNames(raw: String?, bookmarkedPerakim: Set<Int>): Map<Int, String> =
        decodeBookmarkedPerekNames(raw, bookmarkedPerakim).orEmpty()

    /** Like [parseBookmarkedPerekNames], but null marks a corrupt value so callers can report the reset. */
    fun decodeBookmarkedPerekNames(raw: String?, bookmarkedPerakim: Set<Int>): Map<Int, String>? {
        if (raw.isNullOrEmpty()) {
            return emptyMap()
        }
        return try {
            val element = Json.parseToJsonElement(raw)
            if (element is JsonNull) {
                emptyMap()
            } else {
                decodeBookmarkNames(element, bookmarkedPerakim)
            }
        } catch (_: IllegalArgumentException) {
            null
        }
    }


    private fun decodeBookmarkArray(element: JsonElement): Set<Int> {
        require(element is JsonArray) { "bookmarkedPerakim must be an array" }
        val result = mutableSetOf<Int>()
        for (item in element) {
            require(item is JsonPrimitive) { "bookmark id must be numeric" }
            require(!item.isString) { "bookmark id must not be a string" }
            require(JSON_INTEGER_TOKEN.matches(item.content)) { "bookmark id must use JSON integer syntax" }
            val bookmarkId = requireNotNull(item.content.toIntOrNull()) { "bookmark id must fit a 32-bit integer" }
            result += bookmarkId
        }
        return result
    }

    private fun decodeBookmarkNames(element: JsonElement, bookmarkedPerakim: Set<Int>): Map<Int, String> {
        require(element is JsonObject) { "bookmarkedPerekNames must be an object" }
        val result = mutableMapOf<Int, String>()
        for ((key, value) in element) {
            val perekId = requireNotNull(key.toIntOrNull()) { "bookmark-name key must be an integer" }
            val name = when {
                value is JsonNull -> null
                value is JsonPrimitive && value.isString -> value.content
                else -> throw IllegalArgumentException("bookmark name must be a string or null")
            }?.trim().orEmpty()
            if (name.isNotEmpty() && perekId in bookmarkedPerakim) {
                result[perekId] = name
            }
        }
        return result
    }
}
