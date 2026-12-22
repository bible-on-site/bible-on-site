package com.tanah.daily929.dev.diagnostics

import java.io.IOException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

private const val PACKAGED_CONFIG_COMPONENT = "packaged-config"
private const val READ_TRIMMED_ACTION = "read-trimmed"
private const val ASSET_UNREADABLE_DETAIL = "asset-unreadable"

/** Coverage for the host-testable logging and degradation boundary. */
class DiagnosticLoggerTest {
    /** Verifies successful operations pass through without diagnostic noise. */
    @Test
    fun `captureIoDegradation returns successful values without logging`() {
        val writes = mutableListOf<String>()
        val logger = recordingLogger(writes)

        val result = logger.captureIoDegradation(
            component = PACKAGED_CONFIG_COMPONENT,
            action = READ_TRIMMED_ACTION,
            detail = ASSET_UNREADABLE_DETAIL,
            fallback = { "fallback" },
        ) {
            "value"
        }

        assertEquals("value", result)
        assertTrue(writes.isEmpty())
    }

    /** Verifies failure falls back and emits exactly one sanitized warning diagnostic. */
    @Test
    fun `captureIoDegradation logs the failure type and returns the fallback`() {
        val writes = mutableListOf<String>()
        val logger = recordingLogger(writes)

        val result = logger.captureIoDegradation<String?>(
            component = PACKAGED_CONFIG_COMPONENT,
            action = READ_TRIMMED_ACTION,
            detail = ASSET_UNREADABLE_DETAIL,
            fallback = { null },
        ) {
            throw IOException("credential=value must never be logged")
        }

        assertEquals(null, result)
        assertEquals(
            listOf(
                "WARNING|TanahNative|packaged-config.read-trimmed " +
                    "detail=asset-unreadable errorType=IOException",
            ),
            writes,
        )
    }

    /** Verifies unexpected failures are not hidden by the degradation seam. */
    @Test
    fun `captureIoDegradation rethrows failures outside the degradable contract without logging`() {
        val writes = mutableListOf<String>()
        val logger = recordingLogger(writes)

        assertThrows(IllegalStateException::class.java) {
            logger.captureIoDegradation<String?>(
                component = PACKAGED_CONFIG_COMPONENT,
                action = READ_TRIMMED_ACTION,
                detail = ASSET_UNREADABLE_DETAIL,
                fallback = { null },
            ) {
                throw IllegalStateException("programming error")
            }
        }

        assertTrue(writes.isEmpty())
    }

    /** Verifies the shared no-op edge is safe for pure contract tests. */
    @Test
    fun `no-op logger accepts events without a platform runtime`() {
        DiagnosticLogger.NO_OP.log(
            DiagnosticEvent(
                severity = DiagnosticSeverity.INFO,
                component = "contract-test",
                action = "log",
                detail = "no_op",
            ),
        )
    }

    private fun recordingLogger(writes: MutableList<String>): DiagnosticLogger = DiagnosticLogger(
        DiagnosticLogSink { severity, tag, message ->
            writes += "$severity|$tag|$message"
        },
    )
}
