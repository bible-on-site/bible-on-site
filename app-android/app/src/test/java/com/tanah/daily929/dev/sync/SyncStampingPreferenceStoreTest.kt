package com.tanah.daily929.dev.sync

import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.preferences.AppPreferences.Companion.KEY_LAST_LEARNT_PEREK
import com.tanah.daily929.dev.preferences.InMemoryPreferenceStore
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Host coverage for sync stamp persistence and write classification. */
class SyncStampingPreferenceStoreTest {
    /** Migration and device-local writes must not appear as local cloud edits. */
    @Test
    fun stampsOnlySyncedLocalEdits() {
        val raw = InMemoryPreferenceStore()
        val store = SyncStampingPreferenceStore(raw, { 30 })
        store.setWithoutSyncStamp { putBoolean("qriynotEnabled", false) }
        AppPreferences(store).inAppBackButton = AppPreferences.IN_APP_BACK_SHOW
        assertTrue(store.stampsSnapshot().isEmpty())
        assertTrue(PendingWriteQueue(raw).snapshot().isEmpty())

        AppPreferences(store).lastLearntPerek = 27
        AppPreferences(store).lastLearntPerek = null
        val restarted = SyncStampingPreferenceStore(raw, { 1 })
        assertEquals(mapOf(KEY_LAST_LEARNT_PEREK to PreferenceStamp(31, true)), restarted.stampsSnapshot())
    }

    /** A persisted remote clock watermark outranks the local clock even after restart. */
    @Test
    fun advancesPastObservedRemoteClockAfterRestart() {
        val raw = InMemoryPreferenceStore()
        SyncStampingPreferenceStore(raw, { 2 }).metadata.observeRemote(
            mapOf(
                KEY_LAST_LEARNT_PEREK to CloudPreferenceEntry(updatedAtMs = 800, deviceId = "remote", tombstone = true),
            ),
        )
        val restarted = SyncStampingPreferenceStore(raw, { 1 })
        AppPreferences(restarted).lastLearntPerek = 51
        assertEquals(PreferenceStamp(801, false), restarted.stampsSnapshot()[KEY_LAST_LEARNT_PEREK])
    }
}
