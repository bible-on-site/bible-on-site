package com.tanah.daily929.dev.sync

import com.tanah.daily929.dev.contract.LegacyPreferenceParser.BOOKMARKED_PEREK_NAMES_KEY
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.preferences.AppPreferences.Companion.KEY_LAST_LEARNT_PEREK
import com.tanah.daily929.dev.preferences.InMemoryPreferenceStore
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Host coverage for sync stamp persistence and write classification. */
class SyncStampingPreferenceStoreTest {
    @get:Rule
    val folder = TemporaryFolder()

    /** A second rename queues its incoming value instead of the previous stored value. */
    @Test
    fun queuesLatestRenameWithoutBookmarkNamesFile() {
        val store = SyncStampingPreferenceStore(InMemoryPreferenceStore())
        val preferences = AppPreferences(store)
        preferences.bookmarkedPerakim = setOf(11)
        assertTrue(preferences.renameBookmark(11, "First"))
        assertTrue(preferences.renameBookmark(11, "Second"))
        assertEquals(JsonPrimitive("""{"11":"Second"}"""), store.pending.snapshot()[BOOKMARKED_PEREK_NAMES_KEY]?.value)
    }

    /** Bookmark materialization preserves donor data without manufacturing a local edit. */
    @Test
    fun migratesLegacyBookmarkNamesWithoutStamping() {
        val raw = InMemoryPreferenceStore().apply {
            putString(AppPreferences.KEY_BOOKMARKED_PERAKIM, "[11]")
            putString(BOOKMARKED_PEREK_NAMES_KEY, """{"11":"Legacy"}""")
        }
        val namesFile = folder.root.resolve("names.json")
        val store = SyncStampingPreferenceStore(raw, bookmarkNamesFile = namesFile)
        val preferences = AppPreferences(store, namesFile) { source, target -> check(source.renameTo(target)) }
        assertEquals(mapOf(11 to "Legacy"), preferences.bookmarkedPerekNames(setOf(11)))
        assertEquals("{}", raw.getString(BOOKMARKED_PEREK_NAMES_KEY, ""))
        assertNull(store.stampsSnapshot()[BOOKMARKED_PEREK_NAMES_KEY])
        assertTrue(store.pending.snapshot().isEmpty())
    }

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
