package com.tanah.daily929.dev.support

import org.junit.Assert.assertEquals
import org.junit.Test

/** Checks that the defensive text filter removes sensitive values without damaging diagnostics. */
class SupportLogRedactorTest {
    /** Covers ordinary contact, credential, network and local-path representations. */
    @Test
    fun redactsSensitiveValues() {
        val cases = mapOf(
            "Email: Test+label@example.test" to "Email: [REDACTED]",
            "email=Test%40example.test" to "email=[REDACTED]",
            "Phone +972 (50) 123-4567" to "Phone [REDACTED]",
            "Bearer abc.def_123" to "[REDACTED]",
            "Authorization: Basic YTpi==" to "Authorization: [REDACTED]",
            "log authorization=Bearer custom" to "log authorization=[REDACTED]",
            """{"apiKey":"fake key","password":"escaped\" value"}""" to
                """{"apiKey":[REDACTED],"password":[REDACTED]}""",
            "?client_secret=sample%20secret&access-token=token&safe=ok" to
                "?client_secret=[REDACTED]&access-token=[REDACTED]&safe=ok",
            "ip=192.0.2.10:3003" to "ip=[REDACTED]:3003",
            "[2001:db8::1]:443 fe80::1%eth0 ::ffff:192.0.2.1" to "[[REDACTED]]:443 [REDACTED] [REDACTED]",
            "IPv6 2001:0db8:0000:0001:0000:0000:0000:abcd" to "IPv6 [REDACTED]",
            """file="/home/Example User/report.txt" C:\Users\example\local.txt""" to "file=[REDACTED] [REDACTED]",
            "/data/user/0/example/cache /storage/emulated/0/Example" to "[REDACTED] [REDACTED]",
        )
        cases.forEach { (sensitive, expected) ->
            assertEquals(expected, SupportLogRedactor.redact(sensitive))
            assertEquals(expected, SupportLogRedactor.redact(expected))
        }
    }

    /** Leaves empty and non-sensitive structured messages intact. */
    @Test
    fun preservesDiagnosticData() {
        listOf("", "2026-10-03T12:34:56Z INFO content.open detail=ok", "versionName=1.2.3")
            .forEach { assertEquals(it, SupportLogRedactor.redact(it)) }
    }
}
