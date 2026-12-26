package com.tanah.daily929.dev.sync

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.longOrNull

internal object FirestorePreferencesCodec {
    private const val ENTRIES = "entries"
    private const val VALUE = "value"
    private const val TOMBSTONE = "tombstone"
    private const val DEVICE_ID = "deviceId"
    private const val UPDATED_AT = "updatedAt"
    private const val SCHEMA_VERSION = "schemaVersion"

    fun encode(
        document: PreferencesCloudDocument,
        deviceId: String,
        deletedField: Any? = null,
    ): Map<String, Any> = mapOf(
        SCHEMA_VERSION to 1L,
        DEVICE_ID to deviceId,
        ENTRIES to document.mapValues { (_, entry) ->
            buildMap {
                put(UPDATED_AT, entry.updatedAtMs)
                if (entry.tombstone) {
                    put(TOMBSTONE, true)
                    if (deletedField != null) put(VALUE, deletedField)
                } else {
                    put(VALUE, encodeValue(entry.value))
                    if (deletedField != null) put(TOMBSTONE, deletedField)
                }
                if (entry.deviceId.isNotEmpty()) put(DEVICE_ID, entry.deviceId)
            }
        },
    )

    fun decode(fields: Map<String, Any?>?): PreferencesCloudDocument? = fields?.let {
        val entries = it[ENTRIES] as? Map<*, *>
        buildMap {
            entries?.forEach { (key, value) ->
                if (key is String && value is Map<*, *>) {
                    decodeEntry(value)?.let { entry -> put(key, entry) }
                }
            }
        }
    }

    private fun decodeEntry(fields: Map<*, *>): CloudPreferenceEntry? {
        val updatedAt = (fields[UPDATED_AT] as? Number)?.integerValue()?.takeIf { it >= 0 } ?: return null
        val tombstone = fields[TOMBSTONE] == true
        val value = if (tombstone) JsonNull else decodeValue(fields[VALUE])
        return value?.let { CloudPreferenceEntry(it, updatedAt, fields[DEVICE_ID] as? String ?: "", tombstone) }
    }

    private fun decodeValue(value: Any?): JsonElement? = when (value) {
        null -> JsonNull
        is String -> JsonPrimitive(value)
        is Boolean -> JsonPrimitive(value)
        is Float, is Double -> JsonPrimitive((value as Number).toDouble())
        is Number -> value.integerValue()?.let(::JsonPrimitive)
        else -> null
    }

    private fun Number.integerValue(): Long? = when (this) {
        is Byte, is Short, is Int, is Long -> toLong()
        else -> null
    }

    private fun encodeValue(value: JsonElement): Any? = when (value) {
        JsonNull -> null
        is JsonPrimitive -> if (value.isString) {
            value.content
        } else {
            value.booleanOrNull ?: value.longOrNull ?: requireNotNull(value.doubleOrNull)
        }
        else -> error("Firestore preferences must be scalar values")
    }
}
