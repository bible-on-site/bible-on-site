package com.tanah.daily929.dev.diagnostics

import java.io.IOException

/** Platform-neutral output edge for structured diagnostic events. */
fun interface DiagnosticLogSink {
    /** Writes one already-sanitized diagnostic message. */
    fun write(severity: DiagnosticSeverity, tag: String, message: String)
}

/**
 * Host-testable logging and crash-free degradation boundary.
 *
 * [captureIoDegradation] is for blocking platform input/output edges where the
 * MAUI app deliberately converts failure into a reduced feature state. It is
 * not a general exception-hiding mechanism: successful values flow through
 * unchanged, failures are classified once, and fallback behavior stays in the
 * caller.
 */
class DiagnosticLogger(
    private val sink: DiagnosticLogSink,
) {
    /** Emits [event] through the platform output edge. */
    fun log(event: DiagnosticEvent) {
        sink.write(event.severity, LOG_TAG, event.toLogMessage())
    }

    /**
     * Runs [operation] and degrades to [fallback] only for a blocking platform
     * I/O failure. Programming errors, cancellation, and non-I/O platform
     * failures propagate unchanged. The logged diagnostic contains the
     * exception type, never its message.
     */
    fun <T> captureIoDegradation(
        component: String,
        action: String,
        detail: String,
        fallback: () -> T,
        operation: () -> T,
    ): T = try {
        operation()
    } catch (ex: IOException) {
        log(
            DiagnosticEvent.forException(
                severity = DiagnosticSeverity.WARNING,
                component = component,
                action = action,
                detail = detail,
                exception = ex,
            ),
        )
        fallback()
    }

    /** Shared diagnostics constants. */
    companion object {
        /** Stable Android log tag for the native rewrite scaffold. */
        const val LOG_TAG = "TanahNative"

        /** Logger used by host-testable contracts until a runtime edge is wired. */
        val NO_OP: DiagnosticLogger = DiagnosticLogger(DiagnosticLogSink { _, _, _ -> })
    }
}
