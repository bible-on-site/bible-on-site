package com.tanah.daily929.dev.sync

import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.preferences.InMemoryPreferenceStore
import java.io.IOException
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Exercises pure convergence through the reconnect boundary. */
class ReconnectSyncCoordinatorTest {
    /** No uid and no document are not permission to upload default preferences. */
    @Test
    fun skipsBlankIdentityAndDoesNotCreateAnEmptyCloudDocument() = runBlocking {
        val cloud = MemoryCloud()
        val store = SyncStampingPreferenceStore(InMemoryPreferenceStore())
        var uid: String? = null
        val sync = ReconnectSyncCoordinator(store, cloud) { uid }
        sync.syncOnReconnect()
        uid = " "
        sync.syncNow()
        assertEquals(0, cloud.reads)
        uid = AUTHENTICATED_UID
        sync.syncNow()
        assertEquals(1, cloud.reads)
        assertEquals(0, cloud.writes)
        assertNull(cloud.document)
    }

    /** Identity establishment precedes the first uid read, matching the MAUI sync startup order. */
    @Test
    fun establishesIdentityBeforeReadingIt() = runBlocking {
        val cloud = MemoryCloud()
        val store = SyncStampingPreferenceStore(InMemoryPreferenceStore())
        val events = mutableListOf<String>()
        var uid: String? = null
        val sync = ReconnectSyncCoordinator(
            preferences = store,
            cloud = cloud,
            ensureAuthenticated = {
                events += "ensure"
                uid = AUTHENTICATED_UID
            },
            authenticatedUid = {
                events += "uid"
                uid
            },
        )

        sync.syncNow()

        assertEquals(listOf("ensure", "uid"), events.take(2))
        assertEquals(1, cloud.reads)
    }

    /** A successful unchanged fetch confirms ties without writing, including tombstones. */
    @Test
    fun appliesRemoteTiesAndTombstonesWithoutWriting() = runBlocking {
        val store = SyncStampingPreferenceStore(InMemoryPreferenceStore(), { 20 })
        val preferences = AppPreferences(store)
        preferences.lastLearntPerek = 15
        val cloud = MemoryCloud(
            mapOf(
                LAST_LEARNT to CloudPreferenceEntry(updatedAtMs = 20, deviceId = "remote", tombstone = true),
                AppPreferences.KEY_IN_APP_BACK_BUTTON to cloudEntry(2, 21),
            ),
        )
        ReconnectSyncCoordinator(store, cloud) { AUTHENTICATED_UID }.syncNow()
        assertNull(preferences.lastLearntPerek)
        assertEquals(AppPreferences.IN_APP_BACK_DEFAULT, preferences.inAppBackButton)
        assertEquals(mapOf(LAST_LEARNT to PreferenceStamp(20, true)), store.stampsSnapshot())
        assertEquals(0, cloud.writes)
        assertTrue(store.pending.snapshot().isEmpty())
    }

    /** Two installations sharing one account converge per key, preserve unknown fields, and propagate deletes. */
    @Test
    fun twoDevicesSharingOneAccountConvergeAndPropagateDeletion() = runBlocking {
        val unknown = cloudEntry(88, 5)
        val cloud = MemoryCloud(mapOf(FUTURE_SCHEMA_FIELD to unknown))
        var clockA = 10L
        val storeA = SyncStampingPreferenceStore(InMemoryPreferenceStore(), { clockA })
        val preferencesA = AppPreferences(storeA)
        val syncA = ReconnectSyncCoordinator(storeA, cloud) { AUTHENTICATED_UID }

        preferencesA.inAppBackButton = AppPreferences.IN_APP_BACK_SHOW
        preferencesA.lastLearntPerek = 15
        syncA.syncNow()

        var document = requireNotNull(cloud.document)
        assertEquals(JsonPrimitive(15), document[LAST_LEARNT]?.value)
        assertFalse(document.containsKey(AppPreferences.KEY_IN_APP_BACK_BUTTON))
        assertEquals(unknown, document[FUTURE_SCHEMA_FIELD])
        assertTrue(storeA.pending.snapshot().isEmpty())

        val clockB = 20L
        val storeB = SyncStampingPreferenceStore(InMemoryPreferenceStore(), { clockB })
        val preferencesB = AppPreferences(storeB)
        val syncB = ReconnectSyncCoordinator(storeB, cloud) { AUTHENTICATED_UID }
        val writesBeforeFreshInstallSync = cloud.writes
        syncB.syncNow()

        assertEquals(15, preferencesB.lastLearntPerek)
        assertEquals(AppPreferences.IN_APP_BACK_DEFAULT, preferencesB.inAppBackButton)
        assertEquals(writesBeforeFreshInstallSync, cloud.writes)
        assertEquals(unknown, cloud.document?.get(FUTURE_SCHEMA_FIELD))

        preferencesB.inAppBackButton = AppPreferences.IN_APP_BACK_HIDE
        preferencesB.lastLearntPerek = 30
        syncB.syncNow()
        document = requireNotNull(cloud.document)
        assertEquals(JsonPrimitive(30), document[LAST_LEARNT]?.value)
        assertFalse(document.containsKey(AppPreferences.KEY_IN_APP_BACK_BUTTON))
        assertEquals(unknown, document[FUTURE_SCHEMA_FIELD])

        syncA.syncNow()
        assertEquals(30, preferencesA.lastLearntPerek)

        clockA = 30
        preferencesA.lastLearntPerek = null
        syncA.syncNow()
        document = requireNotNull(cloud.document)
        assertEquals(true, document[LAST_LEARNT]?.tombstone)
        assertEquals(unknown, document[FUTURE_SCHEMA_FIELD])

        syncB.syncNow()
        assertNull(preferencesB.lastLearntPerek)
        assertEquals(AppPreferences.IN_APP_BACK_HIDE, preferencesB.inAppBackButton)
        assertFalse(cloud.document?.containsKey(AppPreferences.KEY_IN_APP_BACK_BUTTON) == true)
    }

    /** A malformed winner heals at its own timestamp, not the device clock. */
    @Test
    fun healsRejectedValueAndPreservesUnknownFields() = runBlocking {
        val store = SyncStampingPreferenceStore(InMemoryPreferenceStore(), { 20 })
        val preferences = AppPreferences(store)
        preferences.lastLearntPerek = 27
        val futureField = cloudEntry(10, 100)
        val cloud = MemoryCloud(mapOf(LAST_LEARNT to cloudEntry(930, 40), "futureField" to futureField))
        val sync = ReconnectSyncCoordinator(store, cloud) { AUTHENTICATED_UID }
        sync.syncOnReconnect()
        sync.syncOnReconnect()
        assertEquals(27, preferences.lastLearntPerek)
        assertEquals(1, cloud.writes)
        val document = requireNotNull(cloud.document)
        assertEquals(futureField, document["futureField"])
        assertEquals(CloudPreferenceEntry(JsonPrimitive(27), 40, store.deviceId), document[LAST_LEARNT])
        assertEquals(PreferenceStamp(40, false), store.stampsSnapshot()[LAST_LEARNT])
    }

    /** Neither fetch nor write failure may acknowledge a queued edit. */
    @Test
    fun retriesFailuresAndLaterWritesWithoutDroppingEdits() = runBlocking {
        val raw = InMemoryPreferenceStore()
        val store = SyncStampingPreferenceStore(raw, { 25 })
        val preferences = AppPreferences(store)
        preferences.lastLearntPerek = 5
        val cloud = MemoryCloud()
        val sync = ReconnectSyncCoordinator(store, cloud) { AUTHENTICATED_UID }
        val pending = store.pending.snapshot()

        cloud.failFetch = true
        assertFetchOrWriteFails(sync)
        assertEquals(pending, PendingWriteQueue(raw).snapshot())
        cloud.failFetch = false
        cloud.failWrite = true
        assertFetchOrWriteFails(sync)
        assertEquals(pending, PendingWriteQueue(raw).snapshot())

        cloud.failWrite = false
        cloud.beforeWrite = { preferences.lastLearntPerek = 9 }
        sync.syncOnReconnect()
        assertEquals(JsonPrimitive(5), cloud.document?.get(LAST_LEARNT)?.value)
        assertEquals(9, preferences.lastLearntPerek)
        assertFalse(store.pending.snapshot().isEmpty())
        cloud.beforeWrite = {}
        sync.syncOnReconnect()
        assertEquals(JsonPrimitive(9), cloud.document?.get(LAST_LEARNT)?.value)
        assertTrue(store.pending.snapshot().isEmpty())
    }

    private suspend fun assertFetchOrWriteFails(sync: ReconnectSyncCoordinator) {
        val result = runCatching { sync.syncOnReconnect() }
        assertTrue(result.exceptionOrNull() is IOException)
    }

    private companion object {
        const val LAST_LEARNT = "lastLearntPerek"
        const val FUTURE_SCHEMA_FIELD = "futureSchemaField"
    }
}

internal const val AUTHENTICATED_UID = "restored-uid"

internal fun cloudEntry(value: Int, timestamp: Long) = CloudPreferenceEntry(JsonPrimitive(value), timestamp, "remote")

internal class MemoryCloud(var document: PreferencesCloudDocument? = null) : PreferencesCloudStore {
    var reads = 0
    var writes = 0
    var failFetch = false
    var failWrite = false
    var beforeFetch: suspend () -> Unit = {}
    var beforeWrite: () -> Unit = {}

    override suspend fun fetch(uid: String): PreferencesCloudDocument? {
        assertEquals(AUTHENTICATED_UID, uid)
        reads++
        beforeFetch()
        if (failFetch) throw IOException("Offline fetch")
        return document
    }

    override suspend fun write(uid: String, document: PreferencesCloudDocument) {
        assertEquals(AUTHENTICATED_UID, uid)
        if (failWrite) throw IOException("Offline write")
        beforeWrite()
        writes++
        this.document = document
    }
}
