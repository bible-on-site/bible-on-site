package com.tanah.daily929.dev.sync

import com.tanah.daily929.dev.preferences.PreferenceKeyValueStore
import kotlinx.serialization.json.Json

/** Persists the latest unsynced write per key independently of the process lifetime. */
class PendingWriteQueue(private val store: PreferenceKeyValueStore) {
    /** Queues one local value or tombstone, replacing the previous edit to this key. */
    @Synchronized
    internal fun enqueue(key: String, entry: CloudPreferenceEntry) {
        require(key in syncedPreferences)
        save(snapshot() + (key to entry))
    }

    /** Returns a detached view for one sync attempt. */
    @Synchronized
    fun snapshot(): PreferencesCloudDocument {
        val encoded = store.getString(STORAGE_KEY, "")
        return if (encoded.isEmpty()) emptyMap() else Json.decodeFromString(encoded)
    }

    /** Retires only the exact edits already resolved by the confirmed cloud document. */
    @Synchronized
    internal fun acknowledge(confirmed: PreferencesCloudDocument) {
        val current = snapshot()
        val remaining = current.filter { (key, entry) -> confirmed[key] != entry }
        if (remaining != current) save(remaining)
    }

    private fun save(entries: PreferencesCloudDocument) {
        store.putString(STORAGE_KEY, Json.encodeToString(entries))
    }

    private companion object {
        const val STORAGE_KEY = "cloudSyncPendingWrites.v1"
    }
}
