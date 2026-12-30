package com.tanah.daily929.dev

import androidx.test.platform.app.InstrumentationRegistry
import com.tanah.daily929.dev.analytics.AndroidAnalytics
import java.io.File
import org.junit.Assert.assertTrue
import org.junit.Test

/** Verifies the custom runner writes the non-production analytics marker before target-app code runs. */
class AnalyticsSuppressionMarkerTest {
    /** The instrumentation runner creates the target-app marker before target code can launch. */
    @Test
    fun runnerMarksInstrumentedTraffic() {
        val marker = File(
            InstrumentationRegistry.getInstrumentation().targetContext.filesDir,
            AndroidAnalytics.E2E_MARKER_FILE,
        )
        assertTrue("the runner must mark this target data before any launch", marker.isFile)
    }
}
