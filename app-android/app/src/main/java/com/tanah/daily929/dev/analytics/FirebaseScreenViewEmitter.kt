package com.tanah.daily929.dev.analytics

import android.content.Context
import android.os.Bundle
import com.google.firebase.analytics.FirebaseAnalytics
import com.tanah.daily929.dev.sync.FirebaseRuntime

/** Shared Firebase Analytics connection for delivery and explicit collection control. */
internal object FirebaseAnalyticsControl {
    /** Connects the default-app analytics instance from the bundled production wiring. */
    fun connect(context: Context): FirebaseAnalytics {
        val applicationContext = context.applicationContext
        val configuration = FirebaseRuntime.loadConfiguration(applicationContext)
            ?: throw IllegalStateException("google-services configuration unavailable")
        FirebaseRuntime.ensureDefaultApp(applicationContext, configuration)
        return FirebaseAnalytics.getInstance(applicationContext)
    }
}

/**
 * Firebase Analytics delivery edge. Construction initializes the default app
 * from the bundled production wiring and re-enables collection that the
 * manifest deliberately defaults off; lane/E2E policy decides whether this
 * edge is ever constructed.
 */
internal class FirebaseScreenViewEmitter(context: Context) : ScreenViewEmitter {
    private val analytics: FirebaseAnalytics

    init {
        analytics = FirebaseAnalyticsControl.connect(context)
        analytics.setAnalyticsCollectionEnabled(true)
    }

    override fun logScreenView(parameters: Map<String, Any>) {
        analytics.logEvent(FirebaseAnalytics.Event.SCREEN_VIEW, parameters.toBundle())
    }

    private fun Map<String, Any>.toBundle(): Bundle {
        val bundle = Bundle(size)
        for ((key, value) in this) {
            when (value) {
                is String -> bundle.putString(key, value)
                is Int -> bundle.putLong(key, value.toLong())
                is Long -> bundle.putLong(key, value)
                is Double -> bundle.putDouble(key, value)
                is Boolean -> bundle.putBoolean(key, value)
                else -> throw IllegalArgumentException("Unsupported analytics parameter type")
            }
        }
        return bundle
    }
}
