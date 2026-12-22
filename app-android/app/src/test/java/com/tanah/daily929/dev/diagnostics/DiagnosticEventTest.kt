package com.tanah.daily929.dev.diagnostics

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

private const val CONTENT_COMPONENT = "content-database"
private const val PACKAGED_CONFIG_COMPONENT = "packaged-config"
private const val READ_TRIMMED_ACTION = "read-trimmed"
private const val ASSET_UNREADABLE_DETAIL = "asset-unreadable"
private const val OPEN_ACTION = "open"

/** Boundary coverage for low-cardinality diagnostic events. */
class DiagnosticEventTest {
    /** Verifies the exact stable single-line platform message shape. */
    @Test
    fun `toLogMessage formats stable machine tokens`() {
        val event = DiagnosticEvent(
            severity = DiagnosticSeverity.WARNING,
            component = CONTENT_COMPONENT,
            action = OPEN_ACTION,
            detail = "schema_mismatch",
            subject = "tanah-view",
            errorType = "SQLiteException",
        )

        assertEquals(
            "content-database.open subject=tanah-view detail=schema_mismatch errorType=SQLiteException",
            event.toLogMessage(),
        )
    }

    /** Verifies exception diagnostics retain the type but never its potentially sensitive message. */
    @Test
    fun `forException records only the sanitized exception type`() {
        val event = DiagnosticEvent.forException(
            severity = DiagnosticSeverity.WARNING,
            component = PACKAGED_CONFIG_COMPONENT,
            action = READ_TRIMMED_ACTION,
            detail = ASSET_UNREADABLE_DETAIL,
            exception = IllegalStateException("secret=value with whitespace"),
        )

        assertEquals("IllegalStateException", event.errorType)
        assertEquals(
            "packaged-config.read-trimmed detail=asset-unreadable errorType=IllegalStateException",
            event.toLogMessage(),
        )
    }

    /** Verifies anonymous exception classes cannot produce a blank or unstable diagnostic type. */
    @Test
    fun `forException degrades anonymous exception types to the stable exception token`() {
        val event = DiagnosticEvent.forException(
            severity = DiagnosticSeverity.WARNING,
            component = PACKAGED_CONFIG_COMPONENT,
            action = READ_TRIMMED_ACTION,
            detail = ASSET_UNREADABLE_DETAIL,
            exception = object : Exception() {},
        )

        assertEquals("Exception", event.errorType)
    }

    /** Verifies prose, paths, user text, and multiline values are not valid machine tokens. */
    @Test
    fun `machine tokens reject prose paths user text and multiline values`() {
        val invalidValues = listOf(
            "contains whitespace",
            "/tmp/database.sqlite",
            "תוכן משתמש",
            "line-one\nline-two",
            "UPPERCASE",
            "value:with:runtime-input",
        )

        for (invalid in invalidValues) {
            assertThrows(invalid, IllegalArgumentException::class.java) {
                DiagnosticEvent(
                    severity = DiagnosticSeverity.WARNING,
                    component = invalid,
                    action = OPEN_ACTION,
                    detail = "failed",
                )
            }
            assertThrows(invalid, IllegalArgumentException::class.java) {
                DiagnosticEvent(
                    severity = DiagnosticSeverity.WARNING,
                    component = CONTENT_COMPONENT,
                    action = OPEN_ACTION,
                    detail = invalid,
                )
            }
        }

        assertThrows(IllegalArgumentException::class.java) {
            DiagnosticEvent(
                severity = DiagnosticSeverity.WARNING,
                component = CONTENT_COMPONENT,
                action = OPEN_ACTION,
                detail = "failed",
                subject = "user content",
            )
        }
    }

    /** Verifies token length is bounded so runtime values cannot produce unbounded log lines. */
    @Test
    fun `machine tokens reject unbounded length`() {
        val tooLong = "a".repeat(97)

        assertThrows(IllegalArgumentException::class.java) {
            DiagnosticEvent(
                severity = DiagnosticSeverity.WARNING,
                component = CONTENT_COMPONENT,
                action = OPEN_ACTION,
                detail = tooLong,
            )
        }
    }
}
