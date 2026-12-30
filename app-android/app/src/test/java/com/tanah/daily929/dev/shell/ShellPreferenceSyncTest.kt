package com.tanah.daily929.dev.shell

import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.parasha.MinhagPreferences
import com.tanah.daily929.dev.parasha.ParashaCustomPreferences
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.preferences.AppPreferences.Companion.KEY_LAST_LEARNT_PEREK
import com.tanah.daily929.dev.preferences.InMemoryPreferenceStore
import com.tanah.daily929.dev.reminders.DailyReminderPreferences
import com.tanah.daily929.dev.sync.AUTHENTICATED_UID
import com.tanah.daily929.dev.sync.CloudPreferenceEntry
import com.tanah.daily929.dev.sync.MemoryCloud
import com.tanah.daily929.dev.sync.ReconnectSyncCoordinator
import com.tanah.daily929.dev.sync.SyncStampingPreferenceStore
import com.tanah.daily929.dev.sync.cloudEntry
import java.io.IOException
import kotlin.coroutines.EmptyCoroutineContext
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Preference sync triggers and observable updates without an Android or Firebase runtime. */
class ShellPreferenceSyncTest {
    /** No fetch runs before a restored UID exists; reconnect can apply a later server value. */
    @Test
    fun syncsAfterStartupAndOnReconnect() = runBlocking {
        val fixture = Fixture(this)
        fixture.sync.onStartupComplete()
        yield()
        assertEquals(0, fixture.cloud.reads)

        fixture.uid = AUTHENTICATED_UID
        fixture.sync.onStartupComplete()
        yield()
        assertEquals(1, fixture.cloud.reads)
        assertEquals(0, fixture.state.preferenceVersion)

        fixture.cloud.document = mapOf(KEY_LAST_LEARNT_PEREK to cloudEntry(61, 25))
        fixture.sync.onReconnect()
        yield()
        assertEquals(61, fixture.preferences.lastLearntPerek)
        assertEquals(1, fixture.state.preferenceVersion)
        assertEquals(1, fixture.homeRebinds)
        assertEquals(2, fixture.cloud.reads)
        assertEquals(0, fixture.cloud.writes)
        assertTrue(fixture.store.pending.snapshot().isEmpty())

        fixture.sync.onReconnect()
        yield()
        assertEquals(3, fixture.cloud.reads)
        assertEquals(1, fixture.state.preferenceVersion)

        fixture.state.navigationModel.push(ShellRoute.HomeSearch)
        fixture.cloud.document = mapOf(KEY_LAST_LEARNT_PEREK to cloudEntry(62, 35))
        fixture.sync.onReconnect()
        yield()
        assertEquals(2, fixture.state.preferenceVersion)
        assertEquals(1, fixture.homeRebinds)
    }

    /** Startup returns while cloud I/O is pending; a failed fetch leaves the local value intact. */
    @Test
    fun startupDoesNotBlockOnCloudAndFailureKeepsLocalSettings() = runBlocking {
        val fixture = Fixture(this).apply { uid = AUTHENTICATED_UID }
        fixture.store.setWithoutSyncStamp { putInt(KEY_LAST_LEARNT_PEREK, 44) }
        val releaseFetch = Channel<Unit>(Channel.UNLIMITED)
        var gateFetch = true
        fixture.cloud.beforeFetch = {
            if (gateFetch) {
                gateFetch = false
                releaseFetch.receive()
            }
        }

        fixture.sync.onStartupComplete()
        yield()

        assertEquals(1, fixture.cloud.reads)
        assertEquals(44, fixture.preferences.lastLearntPerek)
        assertTrue(fixture.failures.isEmpty())

        releaseFetch.send(Unit)
        yield()
        assertEquals(1, fixture.cloud.writes)
        assertTrue(fixture.failures.isEmpty())

        fixture.cloud.failFetch = true
        fixture.sync.onReconnect()
        yield()
        assertEquals(44, fixture.preferences.lastLearntPerek)
        assertTrue(fixture.failures.single() is IOException)
    }

    /** A burst of changes syncs the final value once, without treating remote applies as edits. */
    @Test
    fun debouncesLocalEdits() = runBlocking {
        val fixture = Fixture(this).apply { uid = AUTHENTICATED_UID }
        fixture.preferences.lastLearntPerek = 11
        yield()
        fixture.preferences.lastLearntPerek = 17
        yield()
        assertEquals(0, fixture.cloud.reads)
        fixture.editQuiet.send(Unit)
        yield()
        assertEquals(1, fixture.cloud.reads)
        assertEquals(1, fixture.cloud.writes)
        assertEquals(JsonPrimitive(17), fixture.cloud.document?.get(KEY_LAST_LEARNT_PEREK)?.value)
        assertTrue(fixture.store.pending.snapshot().isEmpty())
    }

    /** Reminder and Parasha edits replace older cloud values in one debounced sync. */
    @Test
    fun debouncesStampedReminderAndParashaEdits() = runBlocking {
        val fixture = Fixture(this).apply { uid = AUTHENTICATED_UID }
        val reminder = DailyReminderPreferences(fixture.state.preferenceStore) { false }
        val parasha = ParashaCustomPreferences(fixture.state.preferenceStore)
        val reminderKey = DailyReminderPreferences.DAILY_PEREK_KEY
        val aliyahKey = MinhagPreferences.KEY_ALIYAH_CUSTOM
        val haftaraKey = MinhagPreferences.KEY_HAFTARA_CUSTOM
        val donor = "donor"
        fixture.cloud.document = mapOf(
            reminderKey to CloudPreferenceEntry(JsonPrimitive(false), 1, donor),
            aliyahKey to CloudPreferenceEntry(JsonPrimitive(MinhagPreferences.ALL_CUSTOMS), 1, donor),
            haftaraKey to CloudPreferenceEntry(JsonPrimitive(MinhagPreferences.ALL_CUSTOMS), 1, donor),
        )

        reminder.enabled = true
        parasha.aliyahCustom = MinhagPreferences.ALIYAH_CHABAD
        parasha.haftaraCustom = MinhagPreferences.HAFTARA_TEMANI
        val pending = fixture.store.pending.snapshot()
        val stamps = fixture.store.stampsSnapshot()
        assertEquals(setOf(reminderKey, aliyahKey, haftaraKey), pending.keys)
        assertEquals(pending.mapValues { it.value.updatedAtMs }, stamps.mapValues { it.value.updatedAtMs })
        assertEquals(0, fixture.cloud.reads)
        fixture.editQuiet.send(Unit)
        yield()

        assertEquals(1, fixture.cloud.reads)
        assertEquals(1, fixture.cloud.writes)
        assertEquals(pending, fixture.cloud.document)
        assertTrue(fixture.store.pending.snapshot().isEmpty())
        assertTrue(reminder.enabled)
        assertEquals(MinhagPreferences.ALIYAH_CHABAD, parasha.aliyahCustom)
        assertEquals(MinhagPreferences.HAFTARA_TEMANI, parasha.haftaraCustom)
    }

    /** A failed sync leaves the offline edit pending until the next recovery event. */
    @Test
    fun recoversPendingEditsAfterNetworkFailure() = runBlocking {
        val fixture = Fixture(this).apply { uid = AUTHENTICATED_UID }
        fixture.cloud.failFetch = true
        fixture.preferences.lastLearntPerek = 38
        fixture.editQuiet.send(Unit)
        yield()
        assertTrue(fixture.failures.single() is IOException)
        assertTrue(fixture.store.pending.snapshot().containsKey(KEY_LAST_LEARNT_PEREK))

        fixture.cloud.failFetch = false
        fixture.sync.onReconnect()
        yield()
        assertEquals(1, fixture.cloud.writes)
        assertTrue(fixture.store.pending.snapshot().isEmpty())
    }

    /** Resume retries pending changes even when connectivity recovered without a callback. */
    @Test
    fun syncsPendingOfflineEditsOnForegroundResume() = runBlocking {
        val fixture = Fixture(this).apply { uid = AUTHENTICATED_UID }
        fixture.cloud.failFetch = true
        fixture.preferences.lastLearntPerek = 43
        fixture.editQuiet.send(Unit)
        yield()
        val queued = fixture.store.pending.snapshot()
        assertEquals(JsonPrimitive(43), queued.getValue(KEY_LAST_LEARNT_PEREK).value)
        assertEquals(0, fixture.cloud.writes)

        fixture.cloud.failFetch = false
        fixture.sync.onForegroundResumed()
        yield()
        assertEquals(2, fixture.cloud.reads)
        assertEquals(1, fixture.cloud.writes)
        assertEquals(queued, fixture.cloud.document)
        assertTrue(fixture.store.pending.snapshot().isEmpty())
    }

    private class Fixture(scope: CoroutineScope) {
        val editQuiet = Channel<Unit>(Channel.UNLIMITED)
        val cloud = MemoryCloud()
        val failures = mutableListOf<Throwable>()
        var uid: String? = null
        var homeRebinds = 0
        val store = SyncStampingPreferenceStore(InMemoryPreferenceStore(), { 10 }, onLocalEdit = ::onLocalEdit)
        val state = ShellState(store)
        val preferences = AppPreferences(store)
        val sync = ShellPreferenceSync(
            scope,
            ReconnectSyncCoordinator(store, cloud, preferences::notifyRemoteChanged) { uid },
            onFailure = { failures.add(it) },
            workerContext = EmptyCoroutineContext,
            waitForEditQuiet = { editQuiet.receive() },
        )

        init {
            preferences.addChangeListener {
                state.refreshPreferences { homeRebinds++ }
            }
        }

        private fun onLocalEdit() {
            sync.onLocalEdit()
        }
    }
}
