package com.tanah.daily929.dev

import android.os.Bundle
import androidx.test.runner.AndroidJUnitRunner
import com.tanah.daily929.dev.analytics.AndroidAnalytics
import java.io.File

/**
 * Marks target-app data before any instrumented launch. The production-lane
 * analytics edge treats the marker as non-production traffic; tests that
 * capture analytics install an explicit emitter override instead.
 */
class AnalyticsSuppressingTestRunner : AndroidJUnitRunner() {
    override fun onCreate(arguments: Bundle) {
        super.onCreate(arguments)
        File(targetContext.filesDir, AndroidAnalytics.E2E_MARKER_FILE).writeText(MARKER_CONTENT)
    }

    private companion object {
        const val MARKER_CONTENT = "instrumented\n"
    }
}
