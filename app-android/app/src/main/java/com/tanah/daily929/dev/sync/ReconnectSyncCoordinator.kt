package com.tanah.daily929.dev.sync

import com.tanah.daily929.dev.contract.LegacyPreferenceParser.BOOKMARKED_PEREK_NAMES_KEY
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull

/** Serializes explicit and reconnect-triggered sync for the current authenticated Firebase session. */
class ReconnectSyncCoordinator(
    private val preferences: SyncStampingPreferenceStore,
    private val cloud: PreferencesCloudStore,
    private val onPreferencesApplied: () -> Unit = {},
    private val ensureAuthenticated: suspend () -> Unit = {},
    private val authenticatedUid: () -> String?,
) {
    private val sync = Mutex()
    private val queue = preferences.pending

    /** Converges preferences after connectivity is restored. Failures leave the queue available for retry. */
    suspend fun syncOnReconnect() = syncNow()

    /**
     * Establishes the anonymous/real session first, then converges immediately if a
     * session exists; propagates I/O failure or cancellation to the caller.
     */
    suspend fun syncNow() = sync.withLock {
        ensureAuthenticated()
        val uid = authenticatedUid()?.takeUnless(String::isBlank) ?: return@withLock
        syncFor(uid)
    }

    private suspend fun syncFor(uid: String) {
        val remote = cloud.fetch(uid).orEmpty()
        if (authenticatedUid() != uid) return

        val (merged, queued, preferencesChanged) = converge(remote)
        if (preferencesChanged) onPreferencesApplied()
        if (authenticatedUid() != uid) return
        if (merged != remote) cloud.write(uid, merged)
        // An unchanged successful fetch also confirms all of the snapshot's resolutions.
        if (authenticatedUid() == uid) queue.acknowledge(queued)
    }

    private fun converge(remote: PreferencesCloudDocument) = synchronized(preferences) {
        val metadata = preferences.metadata
        metadata.migrateUnstamped(preferences::read)
        val snapshot = capture()
        metadata.observeRemote(remote)
        val document = PreferencesSyncConvergence.merge(
            snapshot.local,
            remote,
            preferences.deviceId,
            metadata.nextStamp(),
        )
        SyncResolution(document, snapshot.queued, applyWinners(document))
    }

    private fun capture(): SyncSnapshot {
        val queued = queue.snapshot()
        val local = stampedEntries().toMutableMap()
        for ((key, pending) in queued) {
            if (pending.updatedAtMs >= (local[key]?.updatedAtMs ?: Long.MIN_VALUE)) local[key] = pending
        }
        return SyncSnapshot(local, queued)
    }

    private fun stampedEntries(): PreferencesCloudDocument = preferences.stampsSnapshot()
        .filterKeys { it in syncedPreferences }
        .mapNotNull { (key, stamp) ->
            val value = if (stamp.tombstone) JsonNull else preferences.read(key)
            value?.let { key to CloudPreferenceEntry(it, stamp.updatedAtMs, preferences.deviceId, stamp.tombstone) }
        }.toMap()

    private fun applyWinners(merged: PreferencesCloudDocument): Boolean {
        val stamps = preferences.stampsSnapshot()
        val orderedKeys = bookmarkKeys + (merged.keys.filter { it in syncedPreferences } - bookmarkKeys)
        var preferencesChanged = false
        for (key in orderedKeys) {
            val entry = merged[key] ?: continue
            val matchesValue = matchesStoredValue(key, entry, preferences.read(key))
            if (!matchesValue || stamps[key] != PreferenceStamp(entry.updatedAtMs, entry.tombstone)) {
                preferences.apply(key, entry)
                preferencesChanged = preferencesChanged || !matchesValue
            }
        }
        return preferencesChanged
    }

    private fun matchesStoredValue(key: String, entry: CloudPreferenceEntry, local: JsonElement?): Boolean {
        if (!entry.tombstone) return local == entry.value
        return local == null || (key == BOOKMARKED_PEREK_NAMES_KEY && isEmptyBookmarkNames(local))
    }

    private data class SyncSnapshot(val local: PreferencesCloudDocument, val queued: PreferencesCloudDocument)

    private data class SyncResolution(
        val merged: PreferencesCloudDocument,
        val queued: PreferencesCloudDocument,
        val preferencesChanged: Boolean,
    )

    private companion object {
        val bookmarkKeys = listOf(BOOKMARK_IDS_KEY, BOOKMARKED_PEREK_NAMES_KEY)
    }
}
