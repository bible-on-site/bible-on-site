package com.tanah.daily929.dev.shell

import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.preferences.AppPreferences.Companion.KEY_LAST_LEARNT_PEREK
import com.tanah.daily929.dev.preferences.InMemoryPreferenceStore
import com.tanah.daily929.dev.sync.AUTHENTICATED_UID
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

    private class Fixture(scope: CoroutineScope) {
        val editQuiet = Channel<Unit>(Channel.UNLIMITED)
        val cloud = MemoryCloud()
        val failures = mutableListOf<Throwable>()
        var uid: String? = null
        val state = ShellState()
        var homeRebinds = 0
        val store = SyncStampingPreferenceStore(InMemoryPreferenceStore(), { 10 }, onLocalEdit = ::onLocalEdit)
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
