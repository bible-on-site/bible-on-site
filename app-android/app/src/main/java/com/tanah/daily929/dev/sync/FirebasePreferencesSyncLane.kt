package com.tanah.daily929.dev.sync

import android.content.Context
import com.tanah.daily929.dev.BuildConfig

/** The production-shaped Firebase preference-sync lane. */
internal fun firebasePreferencesSyncLane(context: Context, deviceId: () -> String): PreferencesSyncLane {
    val identity = FirebaseUserIdentity(context)
    return PreferencesSyncLane(
        cloud = FirestorePreferencesCloudStore(deviceId),
        authenticatedUid = { identity.currentUid },
        ensureAuthenticated = identity::ensureSignedIn,
    )
}

/**
 * Validation lanes never emit to production Firebase by default. An explicit
 * `-PfirebaseEmulator` build uses the same lane against the local emulator;
 * otherwise preference sync stays local-only.
 */
internal fun validationPreferencesSyncLane(context: Context, deviceId: () -> String): PreferencesSyncLane =
    if (BuildConfig.FIREBASE_EMULATOR_ENABLED) {
        firebasePreferencesSyncLane(context, deviceId)
    } else {
        PreferencesSyncLane.Unauthenticated
    }
