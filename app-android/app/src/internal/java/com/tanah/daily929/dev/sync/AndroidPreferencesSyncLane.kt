package com.tanah.daily929.dev.sync

import android.content.Context

@Suppress("UnusedParameter")
internal fun androidPreferencesSyncLane(context: Context, deviceId: () -> String) =
    PreferencesSyncLane.Unauthenticated
