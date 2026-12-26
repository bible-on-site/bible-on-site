package com.tanah.daily929.dev.sync

import android.content.Context
import com.google.firebase.auth.FirebaseAuth
import com.tanah.daily929.dev.debugshell.AndroidFirebaseSdkSnapshotLoader

internal fun androidPreferencesSyncLane(context: Context, deviceId: () -> String): PreferencesSyncLane {
    val auth by lazy {
        AndroidFirebaseSdkSnapshotLoader.loadConfiguration(context)?.let { configuration ->
            AndroidFirebaseSdkSnapshotLoader.ensureDefaultApp(context, configuration)
            FirebaseAuth.getInstance()
        }
    }
    return PreferencesSyncLane(FirestorePreferencesCloudStore(deviceId)) { auth?.currentUser?.uid }
}
