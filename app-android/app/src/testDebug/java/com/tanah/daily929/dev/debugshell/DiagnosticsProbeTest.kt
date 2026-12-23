package com.tanah.daily929.dev.debugshell

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Host coverage for the debug shell's diagnostics degradation interaction layer. */
class DiagnosticsProbeTest {
    /** Verifies the probe observes the exact low-cardinality warning emitted for its synthetic I/O failure. */
    @Test
    fun diagnosticsProbePassesWhenIoDegradationEmitsOneSanitizedWarning() {
        val result = DiagnosticsProbe().run()

        assertEquals(DebugShellProbeStatus.SUCCESS, result.status)
        assertTrue(result.summary.contains("fallback"))
        assertTrue(result.summary.contains("one sanitized warning"))
    }
}
