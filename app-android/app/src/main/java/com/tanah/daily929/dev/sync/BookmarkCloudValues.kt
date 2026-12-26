package com.tanah.daily929.dev.sync

import com.tanah.daily929.dev.preferences.AppPreferences.Companion.MAX_PEREK_ID
import com.tanah.daily929.dev.preferences.AppPreferences.Companion.MIN_PEREK_ID
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.intOrNull

private val PEREK_IDS = MIN_PEREK_ID..MAX_PEREK_ID

private fun JsonElement.parseStoredJson(): JsonElement? = try {
    asText()?.let(Json::parseToJsonElement)
} catch (_: SerializationException) {
    null
}

internal fun parseBookmarkIds(value: JsonElement): Set<Int>? {
    val array = value.parseStoredJson() as? JsonArray ?: return null
    val ids = array.mapNotNull { it.asNumber()?.intOrNull?.takeIf(PEREK_IDS::contains) }
    return ids.takeIf { it.size == array.size }?.toSet()
}

internal fun parseBookmarkNames(value: JsonElement): Map<Int, String>? {
    val obj = value.parseStoredJson() as? JsonObject ?: return null
    val entries = obj.mapNotNull { (key, value) ->
        val id = key.toIntOrNull()?.takeIf(PEREK_IDS::contains)
        val name = value.asText()
        if (id == null || name.isNullOrBlank()) null else id to name
    }
    return entries.takeIf { it.size == obj.size }?.toMap()
}

internal fun isEmptyBookmarkNames(value: JsonElement): Boolean = parseBookmarkNames(value)?.isEmpty() != false

internal fun encodeBookmarkNames(names: Map<Int, String>): JsonPrimitive = JsonPrimitive(
    JsonObject(names.toSortedMap().mapKeys { it.key.toString() }.mapValues { JsonPrimitive(it.value) }).toString(),
)
