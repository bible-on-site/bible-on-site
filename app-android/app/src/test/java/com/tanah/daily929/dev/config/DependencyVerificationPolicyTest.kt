package com.tanah.daily929.dev.config

import com.tanah.daily929.dev.content.repositoryFile
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

private const val VERIFICATION_METADATA = "app-android/gradle/verification-metadata.xml"
private const val UNSIGNED_REASON = "reason=\"Artifact is not signed\""

/** Keeps a regenerated verification file from silently weakening the reviewed trust policy. */
class DependencyVerificationPolicyTest {
    private val metadata = repositoryFile(VERIFICATION_METADATA).readText()

    /** Requires signature and metadata verification against the committed keyring only. */
    @Test
    fun `verification checks metadata and signatures offline from the committed keyring`() {
        assertTrue(metadata.contains("<verify-metadata>true</verify-metadata>"))
        assertTrue(metadata.contains("<verify-signatures>true</verify-signatures>"))
        assertTrue(metadata.contains("<keyring-format>armored</keyring-format>"))
        assertTrue(metadata.contains("<key-servers enabled=\"false\">"))
    }

    /** Rejects the Gradle escape hatches that skip verification for chosen keys or artifacts. */
    @Test
    fun `verification has no ignored keys or trusted artifacts`() {
        assertFalse(metadata.contains("<ignored-key"))
        assertFalse(metadata.contains("<trusted-artifacts"))
    }

    /** Allows checksum-only entries only where the publisher provides no signature. */
    @Test
    fun `checksum entries are limited to unsigned artifacts`() {
        val unreviewed = metadata.lines().filter { line ->
            line.contains("<sha256 ") && !line.contains(UNSIGNED_REASON)
        }
        assertEquals(emptyList<String>(), unreviewed)
    }
}
