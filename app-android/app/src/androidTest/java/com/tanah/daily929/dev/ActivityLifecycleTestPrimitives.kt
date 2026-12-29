package com.tanah.daily929.dev

import android.app.Activity
import android.app.Instrumentation
import android.os.Looper
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry
import androidx.test.runner.lifecycle.Stage
import com.tanah.daily929.dev.reader.ui.PerekReaderSurface

/** Returns the single currently resumed activity, or null while recreation is between instances. */
internal fun Instrumentation.resumedActivity(): Activity? {
    var resumed: Activity? = null
    val readResumed = Runnable {
        resumed = ActivityLifecycleMonitorRegistry.getInstance().getActivitiesInStage(Stage.RESUMED).singleOrNull()
    }
    if (Looper.myLooper() == Looper.getMainLooper()) readResumed.run() else runOnMainSync(readResumed)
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

/** Waits until the native reader surface is attached inside the Compose AndroidView host. */
internal fun Instrumentation.awaitReaderSurface(timeoutMs: Long): PerekReaderSurface? {
    val deadline = SystemClock.uptimeMillis() + timeoutMs
    while (SystemClock.uptimeMillis() < deadline) {
        val surface = resumedActivity()?.window?.decorView?.rootView?.let(::findReaderSurface)
        if (surface != null) {
            return surface
        }
        SystemClock.sleep(RESUMED_ACTIVITY_POLL_MS)
    }
    return null
}

internal fun findReaderSurface(view: View): PerekReaderSurface? = view.findInTree { true }

/** Depth-first view-tree order, including [this] root. */
internal fun View.selfAndDescendants(): Sequence<View> = sequence {
    yield(this@selfAndDescendants)
    if (this@selfAndDescendants is ViewGroup) {
        for (index in 0 until childCount) {
            yieldAll(getChildAt(index).selfAndDescendants())
        }
    }
}

/** First view of type [T] in depth-first order that satisfies [predicate]. */
internal inline fun <reified T : View> View.findInTree(predicate: (T) -> Boolean): T? =
    selfAndDescendants().filterIsInstance<T>().firstOrNull(predicate)

private const val RESUMED_ACTIVITY_POLL_MS = 50L
