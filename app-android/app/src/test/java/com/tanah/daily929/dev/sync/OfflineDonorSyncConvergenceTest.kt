package com.tanah.daily929.dev.sync

import com.tanah.daily929.dev.content.AtomicFileRename
import com.tanah.daily929.dev.contract.LegacyPreferenceParser.BOOKMARKED_PEREK_NAMES_KEY
import com.tanah.daily929.dev.migration.LegacyAndroidSharedPreferences
import com.tanah.daily929.dev.migration.LegacyReadingStateMigration
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.preferences.AppPreferences.Companion.KEY_PEREK_TO_LOAD
import com.tanah.daily929.dev.preferences.InMemoryPreferenceStore
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Hermetic MAUI-donor upgrade followed by offline native edits and a reconnect. */
class OfflineDonorSyncConvergenceTest {
    @get:Rule
    val temporaryFolder = TemporaryFolder()

    /** Donor stamps, native edits and remote-only fields converge without clobbering cloud state. */
    @Test
    fun convergesMigratedAndNativeWritesIntoExistingCloudDocument() = runBlocking {
        val donor = LegacyAndroidSharedPreferences.parse(DONOR_XML)
        val reading = LegacyReadingStateMigration.read(donor, null)
        val raw = InMemoryPreferenceStore()
        val namesFile = temporaryFolder.root.resolve("bookmarked-perek-names.json")
        val rename = AtomicFileRename { source, destination -> check(source.renameTo(destination)) }
        val store = SyncStampingPreferenceStore(raw, { 50 }, namesFile, rename)
        store.setWithoutSyncStamp {
            putInt(KEY_PEREK_TO_LOAD, reading.perekToLoad)
            putInt(LAST_LEARNT, requireNotNull(reading.lastLearntPerek))
            putString(BOOKMARK_IDS_KEY, reading.bookmarkedPerakim.joinToString(",", "[", "]"))
            putString(BOOKMARKED_PEREK_NAMES_KEY, encodeBookmarkNames(reading.bookmarkedPerekNames).content)
            putString(MAUI_STAMPS, requireNotNull(donor.getString(MAUI_STAMPS)))
        }

        val nativeStore = SyncStampingPreferenceStore(raw, { 50 }, namesFile, rename)
        AppPreferences(raw, namesFile, rename)
        val preferences = AppPreferences(nativeStore, namesFile, rename)
        assertEquals(mapOf(11 to "Donor"), preferences.bookmarkedPerekNames(setOf(11)))
        preferences.lastLearntPerek = null
        preferences.qriynotEnabled = false
        assertTrue(preferences.renameBookmark(11, "Offline native name"))

        val restarted = SyncStampingPreferenceStore(raw, { 60 }, namesFile, rename)
        val unknown = cloudEntry(88, 500)
        val cloud = MemoryCloud(
            mapOf(
                KEY_PEREK_TO_LOAD to cloudEntry(0, 8),
                LAST_LEARNT to cloudEntry(7, 20),
                "masoraMenuEnabled" to remoteValue(JsonPrimitive(true), 19),
                BOOKMARK_IDS_KEY to remoteValue(JsonPrimitive("[11,12]"), 70),
                "futureSchemaField" to unknown,
            ),
        )
        val sync = ReconnectSyncCoordinator(restarted, cloud) { AUTHENTICATED_UID }
        sync.syncOnReconnect()
        sync.syncOnReconnect()

        val merged = requireNotNull(cloud.document)
        assertEquals(1, cloud.writes)
        assertEquals(JsonPrimitive(1), merged[KEY_PEREK_TO_LOAD]?.value)
        assertEquals(12L, merged[KEY_PEREK_TO_LOAD]?.updatedAtMs)
        assertEquals(JsonPrimitive(false), merged["qriynotEnabled"]?.value)
        assertEquals(true, merged[LAST_LEARNT]?.tombstone)
        assertEquals(unknown, merged["futureSchemaField"])
        assertNull(preferences.lastLearntPerek)
        assertTrue(preferences.masoraMenuEnabled)
        assertEquals(setOf(11, 12), preferences.bookmarkedPerakim)
        assertEquals(mapOf(11 to "Offline native name"), preferences.bookmarkedPerekNames(setOf(11, 12)))
        assertEquals(JsonPrimitive("""{"11":"Offline native name"}"""), merged[BOOKMARKED_PEREK_NAMES_KEY]?.value)
        assertTrue(restarted.pending.snapshot().isEmpty())
    }

    /** Remote IDs apply before names, and orphan labels are removed from local and cloud state. */
    @Test
    fun prunesOrphanNamesWithoutExportingFreshDefaults() = runBlocking {
        val store = SyncStampingPreferenceStore(InMemoryPreferenceStore(), { 10 })
        val preferences = AppPreferences(store)
        val cloud = MemoryCloud(
            mapOf(
                BOOKMARK_IDS_KEY to remoteValue(JsonPrimitive("[12]"), 20),
                BOOKMARKED_PEREK_NAMES_KEY to remoteValue(JsonPrimitive("""{"9":"Orphan","12":"Keep"}"""), 25),
            ),
        )
        val sync = ReconnectSyncCoordinator(store, cloud) { AUTHENTICATED_UID }
        sync.syncNow()
        sync.syncNow()
        assertEquals(setOf(12), preferences.bookmarkedPerakim)
        assertEquals(mapOf(12 to "Keep"), preferences.bookmarkedPerekNames(setOf(12)))
        val merged = requireNotNull(cloud.document)
        assertEquals(setOf(BOOKMARK_IDS_KEY, BOOKMARKED_PEREK_NAMES_KEY), merged.keys)
        assertEquals(JsonPrimitive("""{"12":"Keep"}"""), merged[BOOKMARKED_PEREK_NAMES_KEY]?.value)
        assertEquals(26L, merged[BOOKMARKED_PEREK_NAMES_KEY]?.updatedAtMs)
        assertEquals(1, cloud.writes)
    }

    private fun remoteValue(value: JsonPrimitive, timestamp: Long) = CloudPreferenceEntry(value, timestamp, "remote")

    private companion object {
        const val LAST_LEARNT = "lastLearntPerek"
        const val MAUI_STAMPS = "cloudSyncStamps.v1"
        val DONOR_XML = """
            <map>
              <int name="perekToLoad" value="1" />
              <int name="lastLearntPerek" value="10" />
              <string name="bookmarkedPerakim">[11]</string>
              <string name="bookmarkedPerekNames">{"11":"Donor"}</string>
              <string name="cloudSyncStamps.v1">{"perekToLoad":{"UpdatedAtMs":12,"Tombstone":false}}</string>
            </map>
        """.trimIndent()
    }
}
