package com.tanah.daily929.dev

import android.app.Activity
import android.app.Instrumentation
import android.os.SystemClock
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry
import androidx.test.runner.lifecycle.Stage

/** Returns the single currently resumed activity, or null while recreation is between instances. */
internal fun Instrumentation.resumedActivity(): Activity? {
    var resumed: Activity? = null
    runOnMainSync {
        resumed = ActivityLifecycleMonitorRegistry.getInstance().getActivitiesInStage(Stage.RESUMED).singleOrNull()
    }
    return resumed
}

/** Recreates [original] and waits until its replacement reaches the resumed stage. */
internal fun Instrumentation.recreateAndAwaitResumed(original: Activity, timeoutMs: Long): Activity? {
    runOnMainSync { original.recreate() }
    val deadline = SystemClock.uptimeMillis() + timeoutMs
    while (SystemClock.uptimeMillis() < deadline) {
        val replacement = resumedActivity()
        if (replacement != null && replacement !== original) {
            return replacement
        }
        SystemClock.sleep(RESUMED_ACTIVITY_POLL_MS)
    }
    return null
}

private const val RESUMED_ACTIVITY_POLL_MS = 50L
