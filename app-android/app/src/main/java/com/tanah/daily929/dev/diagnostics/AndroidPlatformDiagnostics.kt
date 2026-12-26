package com.tanah.daily929.dev.diagnostics

import android.util.Log
import com.tanah.daily929.dev.support.SupportLogBuffer

/** Android runtime edge for structured diagnostics. */
object AndroidPlatformDiagnostics {
    /** Creates a logger backed by Android's platform log without exposing exception messages. */
    fun createLogger(): DiagnosticLogger = DiagnosticLogger(
        DiagnosticLogSink { severity, tag, message ->
            SupportLogBuffer.runtime.append("${severity.name} $tag: $message")
            Log.println(severity.toAndroidPriority(), tag, message)
        },
    )

    private fun DiagnosticSeverity.toAndroidPriority(): Int = when (this) {
        DiagnosticSeverity.INFO -> Log.INFO
        DiagnosticSeverity.WARNING -> Log.WARN
        DiagnosticSeverity.ERROR -> Log.ERROR
    }
}
