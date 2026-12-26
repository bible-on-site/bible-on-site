package com.tanah.daily929.dev.sync

import com.tanah.daily929.dev.contract.LegacyPreferenceParser.BOOKMARKED_PEREK_NAMES_KEY
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.JsonNull

/** Serializes explicit and reconnect-triggered sync for the current authenticated Firebase session. */
class ReconnectSyncCoordinator(
    private val preferences: SyncStampingPreferenceStore,
    private val cloud: PreferencesCloudStore,
    private val authenticatedUid: () -> String?,
) {
    private val sync = Mutex()
    private val queue = preferences.pending

    /** Converges preferences after connectivity is restored. Failures leave the queue available for retry. */
    suspend fun syncOnReconnect() = syncNow()

    /** Converges immediately if a session exists; propagates I/O failure or cancellation to the caller. */
    suspend fun syncNow() = sync.withLock {
        val uid = authenticatedUid()?.takeUnless(String::isBlank) ?: return@withLock
        val remote = cloud.fetch(uid).orEmpty()
        if (authenticatedUid() != uid) return@withLock

        val (merged, queued) = synchronized(preferences) {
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
            applyWinners(document)
            document to snapshot.queued
        }
        if (authenticatedUid() != uid) return@withLock
        if (merged != remote) cloud.write(uid, merged)
        // An unchanged successful fetch also confirms all of the snapshot's resolutions.
        if (authenticatedUid() == uid) queue.acknowledge(queued)
    }

    private fun capture(): SyncSnapshot {
        val queued = queue.snapshot()
        val local = preferences.stampsSnapshot().filterKeys { it in syncedPreferences }.mapNotNull { (key, stamp) ->
            val value = if (stamp.tombstone) JsonNull else preferences.read(key)
            value?.let { key to CloudPreferenceEntry(it, stamp.updatedAtMs, preferences.deviceId, stamp.tombstone) }
        }.toMap().toMutableMap()
        for ((key, pending) in queued) {
            if (pending.updatedAtMs >= (local[key]?.updatedAtMs ?: Long.MIN_VALUE)) local[key] = pending
        }
        return SyncSnapshot(local, queued)
    }

    private fun applyWinners(merged: PreferencesCloudDocument) {
        val stamps = preferences.stampsSnapshot()
        val orderedKeys = bookmarkKeys + (merged.keys.filter { it in syncedPreferences } - bookmarkKeys)
        for (key in orderedKeys) {
            val entry = merged[key] ?: continue
            val localValue = preferences.read(key)
            val desired = if (entry.tombstone) null else entry.value
            val alreadyClearedNames = entry.tombstone && key == BOOKMARKED_PEREK_NAMES_KEY &&
                localValue != null && isEmptyBookmarkNames(localValue)
            if (stamps[key] != PreferenceStamp(entry.updatedAtMs, entry.tombstone) ||
                (localValue != desired && !alreadyClearedNames)) {
                preferences.apply(key, entry)
            }
        }
    }

    private data class SyncSnapshot(val local: PreferencesCloudDocument, val queued: PreferencesCloudDocument)

    private companion object {
        val bookmarkKeys = listOf(BOOKMARK_IDS_KEY, BOOKMARKED_PEREK_NAMES_KEY)
    }
}
