package com.tanah.daily929.dev.sync

import com.tanah.daily929.dev.contract.LegacyPreferenceParser.BOOKMARKED_PEREK_NAMES_KEY
import kotlinx.serialization.json.JsonNull

/** Computes per-field winners without mutating local or cloud storage. */
internal object PreferencesSyncConvergence {
    fun merge(
        local: PreferencesCloudDocument,
        remote: PreferencesCloudDocument,
        deviceId: String,
        repairTimestamp: Long,
    ): PreferencesCloudDocument {
        val merged = remote.toMutableMap()
        for ((key, preference) in syncedPreferences) {
            val candidate = local[key]
            val winner = latest(candidate, remote[key]) ?: continue
            merged[key] = healRejectedValue(winner, candidate, preference, deviceId)
        }
        reconcileBookmarkNames(merged, remote, deviceId, repairTimestamp)
        return merged
    }

    private fun latest(local: CloudPreferenceEntry?, remote: CloudPreferenceEntry?): CloudPreferenceEntry? = when {
        remote == null -> local
        local == null || remote.updatedAtMs >= local.updatedAtMs -> remote
        else -> local
    }

    private fun healRejectedValue(
        winner: CloudPreferenceEntry,
        local: CloudPreferenceEntry?,
        preference: SyncedPreference,
        deviceId: String,
    ): CloudPreferenceEntry {
        if (winner.tombstone || preference.valid(winner.value)) return winner
        val canonical = preference.canonical(local?.takeUnless { it.tombstone }?.value)
        return winner.copy(value = canonical, deviceId = deviceId, tombstone = canonical == JsonNull)
    }

    private fun reconcileBookmarkNames(
        merged: MutableMap<String, CloudPreferenceEntry>,
        remote: PreferencesCloudDocument,
        deviceId: String,
        repairTimestamp: Long,
    ) {
        val namesEntry = merged[BOOKMARKED_PEREK_NAMES_KEY]?.takeUnless { it.tombstone } ?: return
        val names = parseBookmarkNames(namesEntry.value).orEmpty()
        val idsEntry = merged[BOOKMARK_IDS_KEY]?.takeUnless { it.tombstone }
        val ids = idsEntry?.let { parseBookmarkIds(it.value) }.orEmpty()
        val retained = names.filterKeys(ids::contains)
        if (retained != names) {
            val rejected = wasRejectedNamesWinner(remote[BOOKMARKED_PEREK_NAMES_KEY], namesEntry.updatedAtMs)
            merged[BOOKMARKED_PEREK_NAMES_KEY] = CloudPreferenceEntry(
                value = encodeBookmarkNames(retained),
                updatedAtMs = if (rejected) namesEntry.updatedAtMs else repairTimestamp,
                deviceId = deviceId,
            )
        }
    }

    private fun wasRejectedNamesWinner(remote: CloudPreferenceEntry?, timestamp: Long): Boolean =
        remote != null && remote.updatedAtMs == timestamp &&
            !remote.tombstone && parseBookmarkNames(remote.value) == null
}
