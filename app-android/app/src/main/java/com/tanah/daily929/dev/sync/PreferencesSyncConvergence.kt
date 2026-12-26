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
            val cloud = remote[key]
            val candidate = local[key]
            val winner = when {
                cloud == null -> candidate
                candidate == null || cloud.updatedAtMs >= candidate.updatedAtMs -> cloud
                else -> candidate
            } ?: continue
            merged[key] = if (winner.tombstone || preference.valid(winner.value)) {
                winner
            } else {
                val canonical = preference.canonical(candidate?.takeUnless { it.tombstone }?.value)
                winner.copy(value = canonical, deviceId = deviceId, tombstone = canonical == JsonNull)
            }
        }
        reconcileBookmarkNames(merged, remote, deviceId, repairTimestamp)
        return merged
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
            val rejected = remote[BOOKMARKED_PEREK_NAMES_KEY]?.let {
                it.updatedAtMs == namesEntry.updatedAtMs && !it.tombstone && parseBookmarkNames(it.value) == null
            } == true
            merged[BOOKMARKED_PEREK_NAMES_KEY] = CloudPreferenceEntry(
                value = encodeBookmarkNames(retained),
                updatedAtMs = if (rejected) namesEntry.updatedAtMs else repairTimestamp,
                deviceId = deviceId,
            )
        }
    }
}
