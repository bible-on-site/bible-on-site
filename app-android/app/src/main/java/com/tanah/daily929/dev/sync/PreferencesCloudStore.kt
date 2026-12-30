package com.tanah.daily929.dev.sync

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull

/** A cloud field, including its provenance and explicit removal state. */
@Serializable
data class CloudPreferenceEntry(
    val value: JsonElement = JsonNull,
    val updatedAtMs: Long,
    val deviceId: String,
    val tombstone: Boolean = false,
)

/** The per-user document, including fields this version does not recognize. */
typealias PreferencesCloudDocument = Map<String, CloudPreferenceEntry>

/** Authenticated cloud I/O. A failed read must throw rather than return a missing document. */
interface PreferencesCloudStore {
    /** Retrieves the latest preferences or null when no document exists. */
    suspend fun fetch(uid: String): PreferencesCloudDocument?

    /** Returns only when the cloud acknowledges the document. */
    suspend fun write(uid: String, document: PreferencesCloudDocument)
}
