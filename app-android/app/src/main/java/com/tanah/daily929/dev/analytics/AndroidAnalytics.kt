package com.tanah.daily929.dev.analytics

import android.content.Context
import android.util.Log
import com.tanah.daily929.dev.BuildConfig
import java.io.File

/**
 * Process-wide analytics policy and logical-screen fan-in. Debug lanes and
 * instrumentation-marked app data never emit to Firebase; marked non-debug app
 * data also retracts any collection flag persisted before the instrumented run.
 * Activity instance ids distinguish process death from configuration recreation
 * so the first restored duplicate of the pre-recreation visible screen is suppressed.
 */
/** Lane/E2E emission policy, kept pure so host tests pin the production boundary. */
internal object AnalyticsLanePolicy {
    /** Whether ordinary app traffic may construct the Firebase edge. */
    fun emissionAllowed(buildType: String, e2eMarked: Boolean): Boolean = buildType != "debug" && !e2eMarked

    /** Whether a marked non-debug lane must actively retract a collection flag persisted before the suite. */
    fun explicitDisableRequired(buildType: String, e2eMarked: Boolean): Boolean = buildType != "debug" && e2eMarked
}

internal object AndroidAnalytics {
    /** Presence in the target app's files directory marks instrumentation traffic as non-production. */
    const val E2E_MARKER_FILE = "analytics-e2e-suppressed"

    private const val TAG = "AndroidAnalytics"

    private val runtime = AnalyticsRuntime { error ->
        Log.w(TAG, "Analytics delivery failed: ${error.javaClass.simpleName}")
    }
    private val lock = Any()

    @Volatile
    private var testEmitterFactory: (() -> ScreenViewEmitter)? = null

    private var shellSessionId: String? = null
    private var restoredShellSession = false
    private var lastReportedScreen: AnalyticsScreen? = null

    /** Applies lane and E2E policy for this process and prepares the delivery edge. */
    fun configure(context: Context) {
        val override = testEmitterFactory
        val e2eMarked = File(context.filesDir, E2E_MARKER_FILE).isFile
        val active = override != null || AnalyticsLanePolicy.emissionAllowed(BuildConfig.BUILD_TYPE, e2eMarked)
        val applicationContext = context.applicationContext
        if (AnalyticsLanePolicy.explicitDisableRequired(BuildConfig.BUILD_TYPE, e2eMarked)) {
            disableMarkedCollection(applicationContext)
        }
        runtime.configure(active) {
            override?.invoke() ?: FirebaseScreenViewEmitter(applicationContext)
        }
    }

    /** Retracts collection persisted before an instrumented suite without letting that safeguard crash startup. */
    @Suppress("TooGenericExceptionCaught") // Runtime initialization failures must never affect app function.
    private fun disableMarkedCollection(context: Context) {
        try {
            FirebaseAnalyticsControl.connect(context).setAnalyticsCollectionEnabled(false)
        } catch (failure: RuntimeException) {
            Log.w(TAG, "Analytics collection retraction failed: ${failure.javaClass.simpleName}")
        }
    }

    /** Records the current activity instance identity before content reporting starts. */
    fun noteShellSession(sessionId: String) {
        synchronized(lock) {
            restoredShellSession = shellSessionId == sessionId
            shellSessionId = sessionId
        }
    }

    /** Emits one logical screen unless it is the first unchanged duplicate after configuration recreation. */
    fun report(screen: AnalyticsScreen) {
        val suppress = synchronized(lock) {
            val duplicateRestoration = restoredShellSession && screen == lastReportedScreen
            restoredShellSession = false
            if (!duplicateRestoration) {
                lastReportedScreen = screen
            }
            duplicateRestoration
        }
        if (!suppress) {
            runtime.report(screen)
        }
    }

    /** Test-only capture override; installing it intentionally bypasses lane/E2E suppression. */
    internal fun installEmitterFactoryForTests(factory: () -> ScreenViewEmitter) {
        testEmitterFactory = factory
    }

    /** Host-test configuration without an Android Context. */
    internal fun configureForTests(factory: () -> ScreenViewEmitter) {
        installEmitterFactoryForTests(factory)
        runtime.configure(active = true, factory = factory)
    }

    /** Clears process-wide state after a host or instrumentation test. */
    internal fun resetForTests() {
        testEmitterFactory = null
        synchronized(lock) {
            shellSessionId = null
            restoredShellSession = false
            lastReportedScreen = null
        }
        runtime.configure(active = false) {
            ScreenViewEmitter {}
        }
    }
}
