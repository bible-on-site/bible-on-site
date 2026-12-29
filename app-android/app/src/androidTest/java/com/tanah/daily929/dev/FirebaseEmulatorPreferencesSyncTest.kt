package com.tanah.daily929.dev

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.tanah.daily929.dev.preferences.AndroidPreferenceKeyValueStore
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.sync.ReconnectSyncCoordinator
import com.tanah.daily929.dev.sync.SyncStampingPreferenceStore
import com.tanah.daily929.dev.sync.androidPreferencesSyncLane
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Explicit `-PfirebaseEmulator` validation of the production-shaped anonymous-auth sync lane. */
@RunWith(AndroidJUnit4::class)
class FirebaseEmulatorPreferencesSyncTest {
    /** Signs in anonymously, acknowledges a preference write, and reads it back from the emulator server. */
    @Test
    fun anonymousSignInSyncsPreferenceRoundTrip() = runBlocking {
        assumeTrue(
            "Firebase emulator validation requires -PfirebaseEmulator",
            BuildConfig.FIREBASE_EMULATOR_ENABLED,
        )
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val store = SyncStampingPreferenceStore(AndroidPreferenceKeyValueStore(context))
        val lane = androidPreferencesSyncLane(context) { store.deviceId }
        val sync = ReconnectSyncCoordinator(
            preferences = store,
            cloud = lane.cloud,
            ensureAuthenticated = lane.ensureAuthenticated,
            authenticatedUid = lane.authenticatedUid,
        )

        AppPreferences(store).lastLearntPerek = 7
        withTimeout(EMULATOR_ROUND_TRIP_BUDGET_MS) { sync.syncNow() }

        val uid = lane.authenticatedUid()
        assertNotNull(uid)
        val document = withTimeout(EMULATOR_ROUND_TRIP_BUDGET_MS) {
            lane.cloud.fetch(requireNotNull(uid))
        }
        assertEquals(JsonPrimitive(7), document?.get("lastLearntPerek")?.value)
    }

    private companion object {
        const val EMULATOR_ROUND_TRIP_BUDGET_MS = 10_000L
    }
}
