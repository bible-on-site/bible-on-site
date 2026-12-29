package com.tanah.daily929.dev

import android.content.Context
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
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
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
        assertEquals(JsonPrimitive(7), document?.get(AppPreferences.KEY_LAST_LEARNT_PEREK)?.value)
    }

    /** Two independent local installs sharing one anonymous account converge through server-acknowledged writes. */
    @Test
    fun twoInstallationsSharingAnonymousAccountConvergeAndPropagateDeletion() = runBlocking {
        assumeTrue(
            "Firebase emulator validation requires -PfirebaseEmulator",
            BuildConfig.FIREBASE_EMULATOR_ENABLED,
        )
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val backingA = isolatedBackingPreferences(context, "firebase_sync_device_a")
        val backingB = isolatedBackingPreferences(context, "firebase_sync_device_b")
        try {
            val storeA = SyncStampingPreferenceStore(AndroidPreferenceKeyValueStore(backingA))
            val storeB = SyncStampingPreferenceStore(AndroidPreferenceKeyValueStore(backingB))
            val preferencesA = AppPreferences(storeA)
            val preferencesB = AppPreferences(storeB)
            val (laneA, syncA) = emulatorSync(context, storeA)
            val (laneB, syncB) = emulatorSync(context, storeB)

            withTimeout(EMULATOR_ROUND_TRIP_BUDGET_MS) {
                laneA.ensureAuthenticated()
                laneB.ensureAuthenticated()
            }
            val uid = laneA.authenticatedUid()
            assertNotNull(uid)
            assertEquals(uid, laneB.authenticatedUid())

            preferencesA.inAppBackButton = AppPreferences.IN_APP_BACK_SHOW
            preferencesA.lastLearntPerek = 7
            withTimeout(EMULATOR_ROUND_TRIP_BUDGET_MS) { syncA.syncNow() }
            withTimeout(EMULATOR_ROUND_TRIP_BUDGET_MS) { syncB.syncNow() }
            assertEquals(7, preferencesB.lastLearntPerek)
            assertEquals(AppPreferences.IN_APP_BACK_DEFAULT, preferencesB.inAppBackButton)

            var document = withTimeout(EMULATOR_ROUND_TRIP_BUDGET_MS) {
                laneA.cloud.fetch(requireNotNull(uid))
            }
            assertEquals(JsonPrimitive(7), document?.get(AppPreferences.KEY_LAST_LEARNT_PEREK)?.value)
            assertFalse(document?.containsKey(AppPreferences.KEY_IN_APP_BACK_BUTTON) == true)

            preferencesB.lastLearntPerek = 30
            withTimeout(EMULATOR_ROUND_TRIP_BUDGET_MS) { syncB.syncNow() }
            withTimeout(EMULATOR_ROUND_TRIP_BUDGET_MS) { syncA.syncNow() }
            assertEquals(30, preferencesA.lastLearntPerek)

            preferencesA.lastLearntPerek = null
            withTimeout(EMULATOR_ROUND_TRIP_BUDGET_MS) { syncA.syncNow() }
            document = withTimeout(EMULATOR_ROUND_TRIP_BUDGET_MS) {
                laneA.cloud.fetch(requireNotNull(uid))
            }
            assertEquals(true, document?.get(AppPreferences.KEY_LAST_LEARNT_PEREK)?.tombstone)
            withTimeout(EMULATOR_ROUND_TRIP_BUDGET_MS) { syncB.syncNow() }
            assertNull(preferencesB.lastLearntPerek)
        } finally {
            backingA.edit().clear().apply()
            backingB.edit().clear().apply()
        }
    }

    private fun isolatedBackingPreferences(context: Context, name: String) =
        context.getSharedPreferences(name, Context.MODE_PRIVATE).also { it.edit().clear().apply() }

    private fun emulatorSync(context: Context, store: SyncStampingPreferenceStore) =
        androidPreferencesSyncLane(context) { store.deviceId }.let { lane ->
            lane to ReconnectSyncCoordinator(
                preferences = store,
                cloud = lane.cloud,
                ensureAuthenticated = lane.ensureAuthenticated,
                authenticatedUid = lane.authenticatedUid,
            )
        }

    private companion object {
        const val EMULATOR_ROUND_TRIP_BUDGET_MS = 10_000L
    }
}
