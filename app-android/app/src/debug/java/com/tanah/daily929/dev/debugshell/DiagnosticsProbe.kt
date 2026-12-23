package com.tanah.daily929.dev.debugshell

import com.tanah.daily929.dev.diagnostics.DiagnosticLogSink
import com.tanah.daily929.dev.diagnostics.DiagnosticLogger
import java.io.IOException

private const val FALLBACK_VALUE = "degraded-fallback"
private const val SYNTHETIC_IO_FAILURE = "synthetic debug-shell io failure"
private const val EXPECTED_DIAGNOSTIC_WRITE =
    "WARNING|TanahNative|debug-shell.io-degradation detail=crash-free-fallback errorType=IOException"

internal class DiagnosticsProbe {
    fun run(): DebugShellProbeResult {
        val writes = mutableListOf<String>()
        val logger = DiagnosticLogger(
            DiagnosticLogSink { severity, tag, message ->
                writes += "$severity|$tag|$message"
            },
        )
        val outcome = try {
            logger.captureIoDegradation(
                component = "debug-shell",
                action = "io-degradation",
                detail = "crash-free-fallback",
                fallback = { FALLBACK_VALUE },
            ) {
                throw IOException(SYNTHETIC_IO_FAILURE)
            }
        } catch (_: IOException) {
            null
        }
        val passed = outcome == FALLBACK_VALUE && writes == listOf(EXPECTED_DIAGNOSTIC_WRITE)
        return DebugShellProbeResult(
            kind = DebugShellProbeKind.DIAGNOSTICS_DEGRADATION,
            status = if (passed) DebugShellProbeStatus.SUCCESS else DebugShellProbeStatus.FAILURE,
            summary = if (passed) {
                "I/O degradation returned the fallback and emitted one sanitized warning"
            } else {
                "I/O degradation seam did not produce the expected fallback/warning pair"
            },
        )
    }
}
