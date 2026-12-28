package com.tanah.daily929.dev

import android.app.Activity
import android.app.Instrumentation
import android.content.Intent
import androidx.annotation.RequiresApi
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

/** Captures and blocks outgoing view and send-to intents, so no external app has to be installed. */
@RequiresApi(26)
internal class MiscScreensExternalActionRecorder : Instrumentation.ActivityMonitor() {
    private val actions = LinkedBlockingQueue<Pair<String, String>>()

    override fun onStartActivity(intent: Intent): Instrumentation.ActivityResult? {
        val action = intent.action
        if (action != Intent.ACTION_VIEW && action != Intent.ACTION_SENDTO) return null
        actions.add(action to intent.dataString.orEmpty())
        return Instrumentation.ActivityResult(Activity.RESULT_CANCELED, null)
    }

    /** The next intercepted `action to url`, or null when nothing left the app. */
    fun next(timeoutMs: Long): Pair<String, String>? = actions.poll(timeoutMs, TimeUnit.MILLISECONDS)
}
