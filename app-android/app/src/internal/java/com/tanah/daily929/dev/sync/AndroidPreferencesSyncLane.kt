package com.tanah.daily929.dev.sync

import android.content.Context

/** Internal validation syncs only through an explicitly compiled emulator lane. */
internal fun androidPreferencesSyncLane(context: Context, deviceId: () -> String) =
    validationPreferencesSyncLane(context, deviceId)
