package com.tanah.daily929.dev.diagnostics

/** Severity passed through to the platform logging edge. */
enum class DiagnosticSeverity {
    /** Routine lifecycle or migration evidence useful while debugging. */
    INFO,

    /** A feature degraded without blocking startup or reading. */
    WARNING,

    /** A boundary failed in a way that requires investigation. */
    ERROR,
}

/**
 * Structured low-cardinality diagnostic event.
 *
 * The token fields deliberately reject prose, whitespace, paths, Hebrew user
 * content, and arbitrary runtime values. Exception messages are never part of
 * the event: they can contain paths, server input, or credential material.
 * Platform diagnostics receive only the exception type beside the caller's
 * machine-actionable classification tokens.
 */
data class DiagnosticEvent(
    /** Severity passed through to the platform logging edge. */
    val severity: DiagnosticSeverity,
    /** Stable lowercase machine token identifying the owning boundary. */
    val component: String,
    /** Stable lowercase machine token identifying the attempted operation. */
    val action: String,
    /** Stable lowercase machine token classifying the outcome or degradation. */
    val detail: String,
    /** Optional lowercase machine token identifying the entity operated on. */
    val subject: String? = null,
    /** Sanitized exception simple class name, without its message. */
    val errorType: String? = null,
) {
    init {
        require(isMachineToken(component)) { "Invalid diagnostic component token" }
        require(isMachineToken(action)) { "Invalid diagnostic action token" }
        require(isMachineToken(detail)) { "Invalid diagnostic detail token" }
        require(subject == null || isMachineToken(subject)) { "Invalid diagnostic subject token" }
        require(errorType == null || ERROR_TYPE.matches(errorType)) { "Invalid diagnostic error type" }
    }

    /** Formats the stable single-line message passed to platform logging. */
    fun toLogMessage(): String = buildString {
        append(component)
        append('.')
        append(action)
        if (subject != null) {
            append(" subject=")
            append(subject)
        }
        append(" detail=")
        append(detail)
        if (errorType != null) {
            append(" errorType=")
            append(errorType)
        }
    }

    /** Event factory operations. */
    companion object {
        private const val MAX_TOKEN_LENGTH = 96
        private val MACHINE_TOKEN = Regex("[a-z0-9][a-z0-9._-]{0,95}")
        private val ERROR_TYPE = Regex("[A-Za-z0-9_]{1,96}")

        /** Returns whether [value] is a bounded lowercase ASCII machine token. */
        fun isMachineToken(value: String): Boolean = MACHINE_TOKEN.matches(value)

        /**
         * Creates an event for [exception] using only its simple type name.
         * Anonymous exception classes degrade to the stable `Exception` token.
         */
        fun forException(
            severity: DiagnosticSeverity,
            component: String,
            action: String,
            detail: String,
            exception: Exception,
        ): DiagnosticEvent = DiagnosticEvent(
            severity = severity,
            component = component,
            action = action,
            detail = detail,
            errorType = exception.errorTypeToken(),
        )

        private fun Exception.errorTypeToken(): String {
            val simpleName = javaClass.simpleName.take(MAX_TOKEN_LENGTH)
            val sanitized = simpleName.filter {
                it in 'a'..'z' || it in 'A'..'Z' || it in '0'..'9' || it == '_'
            }
            return sanitized.ifEmpty { "Exception" }
        }
    }
}
