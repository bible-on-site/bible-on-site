package com.tanah.daily929.dev.sync

internal class PreferencesSyncLane(
    val cloud: PreferencesCloudStore,
    val authenticatedUid: () -> String?,
    val ensureAuthenticated: suspend () -> Unit = {},
) {
    companion object {
        val Unauthenticated = PreferencesSyncLane(
            cloud = object : PreferencesCloudStore {
                override suspend fun fetch(uid: String): PreferencesCloudDocument? = null
                override suspend fun write(uid: String, document: PreferencesCloudDocument) = Unit
            },
            authenticatedUid = { null },
        )
    }
}
