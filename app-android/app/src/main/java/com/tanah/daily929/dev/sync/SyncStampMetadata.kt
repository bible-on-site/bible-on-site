package com.tanah.daily929.dev.sync

import com.tanah.daily929.dev.contract.LegacyPreferenceParser.BOOKMARKED_PEREK_NAMES_KEY
import com.tanah.daily929.dev.preferences.PreferenceKeyValueStore
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement

/** Timestamp and deletion state in the same JSON shape as the MAUI donor. */
@Serializable
data class PreferenceStamp(
    @SerialName("UpdatedAtMs") val updatedAtMs: Long,
    @SerialName("Tombstone") val tombstone: Boolean,
)

/** Durable stamps and clock watermark; guarded by the owning preference decorator. */
internal class SyncStampMetadata(
    private val store: PreferenceKeyValueStore,
    private val pending: PendingWriteQueue,
    private val nowMs: () -> Long,
) {
    var stamps = loadStamps()
        private set
    private var floor = store.getString(FLOOR_KEY, "").toLongOrNull() ?: 0L

    fun migrateUnstamped(read: (String) -> JsonElement?) {
        val queued = pending.snapshot()
        val keys = syncedPreferences.keys - stamps.keys - queued.keys
        val present = keys.filter { key ->
            val value = read(key)
            value != null && syncedPreferences.getValue(key).valid(value) &&
                (key != BOOKMARKED_PEREK_NAMES_KEY || !isEmptyBookmarkNames(value))
        }
        if (present.isNotEmpty()) {
            val stamp = PreferenceStamp(nextStamp(queued), false)
            saveStamps(stamps + present.associateWith { stamp })
        }
    }

    fun observeRemote(document: PreferencesCloudDocument) {
        val highest = document.filterKeys { it in syncedPreferences }.values.maxOfOrNull { it.updatedAtMs }
        if (highest != null && highest >= floor) {
            val updated = highest.nextTimestamp()
            store.putString(FLOOR_KEY, updated.toString())
            floor = updated
        }
    }

    fun nextStamp(queued: PreferencesCloudDocument = pending.snapshot()): Long {
        val newest = maxOf(
            stamps.values.maxOfOrNull { it.updatedAtMs } ?: 0L,
            queued.values.maxOfOrNull { it.updatedAtMs } ?: 0L,
        )
        return maxOf(nowMs(), floor, newest.nextTimestamp())
    }

    fun stamp(key: String, entry: CloudPreferenceEntry) {
        val stamp = PreferenceStamp(entry.updatedAtMs, entry.tombstone)
        if (stamps[key] != stamp) saveStamps(stamps + (key to stamp))
    }

    private fun saveStamps(updated: Map<String, PreferenceStamp>) {
        store.putString(STAMPS_KEY, Json.encodeToString(updated))
        stamps = updated
    }

    private fun loadStamps(): Map<String, PreferenceStamp> {
        val encoded = store.getString(STAMPS_KEY, "")
        if (encoded.isEmpty()) return emptyMap()
        return try {
            Json.decodeFromString(encoded)
        } catch (exception: SerializationException) {
            System.err.println("Stored preference sync stamps reset: ${exception.message}")
            emptyMap()
        }
    }

    private companion object {
        const val STAMPS_KEY = "cloudSyncStamps.v1"
        const val FLOOR_KEY = "cloudSyncFloor.v1"

        fun Long.nextTimestamp(): Long = if (this == Long.MAX_VALUE) this else this + 1
    }
}
