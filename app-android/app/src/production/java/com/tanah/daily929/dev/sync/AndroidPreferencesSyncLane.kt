package com.tanah.daily929.dev.sync

import android.content.Context

/** The unsigned production-shaped scaffold wires the release Firebase lane it validates. */
internal fun androidPreferencesSyncLane(context: Context, deviceId: () -> String) =
    firebasePreferencesSyncLane(context, deviceId)
