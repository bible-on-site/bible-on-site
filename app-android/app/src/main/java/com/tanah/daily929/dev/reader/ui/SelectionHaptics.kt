package com.tanah.daily929.dev.reader.ui

import android.content.Context
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.util.Log

/** Android selection haptics — the reference's best-effort 50 ms vibration on selection-mode entry. */
internal object SelectionHaptics {
    /** The exact one-shot duration the Android reference uses. */
    const val SELECTION_VIBRATION_MILLIS = 50L

    /** Vibrates best-effort; haptic failure must never break selection. */
    fun trigger(context: Context) {
        try {
            val vibrator = vibrator(context) ?: return
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                vibrator.vibrate(
                    VibrationEffect.createOneShot(
                        SELECTION_VIBRATION_MILLIS,
                        VibrationEffect.DEFAULT_AMPLITUDE,
                    ),
                )
            } else {
                @Suppress("DEPRECATION")
                vibrator.vibrate(SELECTION_VIBRATION_MILLIS)
            }
        } catch (error: SecurityException) {
            Log.w(TAG, "Selection haptic feedback failed", error)
        }
    }

    private fun vibrator(context: Context): Vibrator? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        context.getSystemService(VibratorManager::class.java)?.defaultVibrator
    } else {
        context.getSystemService(Vibrator::class.java)
    }

    private const val TAG = "SelectionHaptics"
}
