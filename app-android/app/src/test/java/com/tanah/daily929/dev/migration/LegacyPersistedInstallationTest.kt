package com.tanah.daily929.dev.migration

import org.junit.Assert.assertEquals
import org.junit.Test

private const val FID = "fid-placeholder-value"
private const val TOKEN_CREATION_EPOCH = 1798072400L
private const val EXPIRES_IN_SECS = 604800L
private const val STATUS_UNREGISTERED = 1

/** Boundary coverage for the read-only Firebase Installations persistence decoder. */
class LegacyPersistedInstallationTest {
    /** Verifies the schema captured from the real production closure decodes to identity metadata only. */
    @Test
    fun `read decodes a registered installation without token material`() {
        val state = LegacyPersistedInstallation.read(installationJson(status = 3))

        assertEquals(
            LegacyPersistedInstallationState.PersistedInstallation(
                fid = FID,
                registered = true,
                tokenCreationEpochInSecs = TOKEN_CREATION_EPOCH,
                expiresInSecs = EXPIRES_IN_SECS,
            ),
            state,
        )
    }

    /** Verifies non-registered status values survive as unregistered identity state. */
    @Test
    fun `read exposes unregistered status faithfully`() {
        val state = LegacyPersistedInstallation.read(installationJson(status = STATUS_UNREGISTERED))

        assertEquals(
            false,
            (state as LegacyPersistedInstallationState.PersistedInstallation).registered,
        )
    }

    /** Verifies absent, malformed, and keyless documents never become installation state. */
    @Test
    fun `read treats absent and malformed documents without identity leakage`() {
        assertEquals(LegacyPersistedInstallationState.Absent, LegacyPersistedInstallation.read(null))
        assertEquals(LegacyPersistedInstallationState.Malformed, LegacyPersistedInstallation.read("not-json"))
        assertEquals(LegacyPersistedInstallationState.Malformed, LegacyPersistedInstallation.read("{}"))
        assertEquals(
            LegacyPersistedInstallationState.Malformed,
            LegacyPersistedInstallation.read(installationJson(status = 3, fid = "")),
        )
        assertEquals(
            LegacyPersistedInstallationState.Malformed,
            LegacyPersistedInstallation.read("""{"Fid":"$FID"}"""),
        )
    }

    private fun installationJson(status: Int, fid: String = FID): String =
        """{"Fid":"$fid","Status":$status,"AuthToken":"redacted","RefreshToken":"redacted",""" +
            """"TokenCreationEpochInSecs":$TOKEN_CREATION_EPOCH,"ExpiresInSecs":$EXPIRES_IN_SECS}"""
}
