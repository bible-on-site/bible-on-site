package com.tanah.daily929.dev.debugshell

import com.tanah.daily929.dev.content.JavaAtomicFileRename
import com.tanah.daily929.dev.content.withTemporaryDirectory
import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

private const val APPLICATION_ID = "com.tanah.daily929.dev.upgrade"
private const val PERSISTENCE_KEY = "fixture-key"
private const val DONOR_UID = "donor-uid-fixture"
private const val DONOR_FID = "donor-fid-fixture"
private const val OTHER_UID = "other-uid-fixture"
private const val STATUS_SUCCESS = "success"
private const val STATUS_REGISTERED = 3
private const val TOKEN_CREATION_EPOCH = 1798072400
private const val EXPIRES_IN_SECS = 604800

/** Host coverage for the debug-only Firebase continuity probe. */
class FirebaseContinuityProbeTest {
    /** Verifies matching pre-upgrade and SDK identity produce surviving continuity verdicts. */
    @Test
    fun probeReportsSurvivingContinuityWhenSdkEchoesDonorIdentity() = withHarnessFiles { files ->
        files.stageAuthStore(DONOR_UID)
        files.stageInstallation(DONOR_FID)

        val result = files.probe(snapshot = continuitySdkSnapshot(uid = DONOR_UID, fid = DONOR_FID)).run()
        val report = files.readReport()

        assertEquals(DebugShellProbeStatus.SUCCESS, result.status)
        assertEquals(STATUS_SUCCESS, report.status)
        assertEquals("plaintext", report.preUpgrade.authClassification)
        assertEquals(DONOR_UID, report.preUpgrade.authUid)
        assertEquals(DONOR_FID, report.preUpgrade.fid)
        assertEquals(true, report.preUpgrade.fidRegistered)
        assertTrue(report.verdicts.plaintextUidSurvivedInSdk)
        assertTrue(report.verdicts.fidSurvivedInSdk)
        assertTrue(report.verdicts.preUpgradeUserPresent)
        assertEquals(APPLICATION_ID, report.applicationId)
        assertEquals(PERSISTENCE_KEY, report.persistenceKey)
    }

    /** Verifies the server-read outcome propagates into the report shape the harness asserts on. */
    @Test
    fun probePropagatesServerReadOutcomeIntoTheHarnessFacingReport() = withHarnessFiles { files ->
        files.stageAuthStore(DONOR_UID)
        files.stageInstallation(DONOR_FID)
        val snapshot = continuitySdkSnapshot(uid = DONOR_UID, fid = DONOR_FID).copy(
            firestoreUserServerReadOutcome = "success",
            firestoreUserDocumentExists = false,
        )

        files.probe(snapshot = snapshot).run()
        val report = files.readReport()

        assertEquals(2, report.schemaVersion)
        assertEquals(STATUS_SUCCESS, report.postInit.firestoreUserServerReadOutcome)
        assertEquals(false, report.postInit.firestoreUserDocumentExists)
    }

    /** Verifies the never-signed-in negative row reports absence on both sides without degradation. */
    @Test
    fun probeReportsAbsentContinuityRowWithoutDegrading() = withHarnessFiles { files ->
        val result = files.probe(snapshot = continuitySdkSnapshot(uid = null, fid = null)).run()
        val report = files.readReport()

        assertEquals(DebugShellProbeStatus.SUCCESS, result.status)
        assertEquals("absent", report.preUpgrade.authClassification)
        assertFalse(report.preUpgrade.authStorePresent)
        assertFalse(report.preUpgrade.installationPresent)
        assertFalse(report.verdicts.preUpgradeUserPresent)
        assertFalse(report.verdicts.plaintextUidSurvivedInSdk)
        assertFalse(report.verdicts.sdkUserPresentPostUpgrade)
    }

    /** Verifies a diverging SDK user degrades the probe verdict without losing evidence. */
    @Test
    fun probeDegradesWhenSdkUserDiffersFromDonorUser() = withHarnessFiles { files ->
        files.stageAuthStore(DONOR_UID)
        files.stageInstallation(DONOR_FID)

        val result = files.probe(snapshot = continuitySdkSnapshot(uid = OTHER_UID, fid = DONOR_FID)).run()
        val report = files.readReport()

        assertEquals(DebugShellProbeStatus.DEGRADED, result.status)
        assertFalse(report.verdicts.plaintextUidSurvivedInSdk)
        assertTrue(report.verdicts.fidSurvivedInSdk)
        assertEquals(OTHER_UID, report.postInit.sdkAuthUid)
    }

    /** Verifies the encrypted-era classification is reported without plaintext inspection. */
    @Test
    fun probeReportsEncryptedClassificationVerbatim() = withHarnessFiles { files ->
        files.stageRawAuthStore("ENCRYPTED:not-plaintext")

        files.probe(snapshot = continuitySdkSnapshot(uid = null, fid = null)).run()
        val report = files.readReport()

        assertEquals("encrypted", report.preUpgrade.authClassification)
        assertEquals(null, report.preUpgrade.authUid)
        assertFalse(report.verdicts.plaintextUidSurvivedInSdk)
    }

    /** Verifies pre-upgrade reads complete before the SDK seam can mutate the sandbox. */
    @Test
    fun probeReadsPreUpgradeStateBeforeInvokingTheSdkSeam() = withHarnessFiles { files ->
        files.stageAuthStore(DONOR_UID)
        files.stageInstallation(DONOR_FID)

        val mutatingLoader: () -> FirebaseSdkSnapshot = {
            files.eraseStagedState()
            continuitySdkSnapshot(uid = DONOR_UID, fid = DONOR_FID)
        }
        files.probe(snapshot = null, loader = mutatingLoader).run()
        val report = files.readReport()

        assertEquals(
            "pre-upgrade reads must capture donor state before the seam runs",
            DONOR_UID,
            report.preUpgrade.authUid,
        )
        assertEquals(DONOR_FID, report.preUpgrade.fid)
    }

    /** Verifies seam failures land in the report instead of crashing the probe. */
    @Test
    fun probeCapturesSeamFailureInTheReport() = withHarnessFiles { files ->
        val throwingLoader: () -> FirebaseSdkSnapshot = { error("boom") }

        val result = files.probe(snapshot = null, loader = throwingLoader).run()
        val report = files.readReport()

        assertEquals(DebugShellProbeStatus.FAILURE, result.status)
        assertEquals("failure", report.status)
        assertEquals("IllegalStateException", report.error)
    }

    private fun withHarnessFiles(test: (HarnessFiles) -> Unit) = withTemporaryDirectory { directory ->
        test(HarnessFiles(directory))
    }

    private class HarnessFiles(rootDirectory: File) {
        private val dataDirectory = File(rootDirectory, "data")
        private val filesDirectory = File(rootDirectory, "files")
        private val authStoreFile = File(dataDirectory, "auth-store.xml")
        private val installationFile = File(filesDirectory, "installation.json")
        private val reportFile = FirebaseContinuityProbe.reportFile(filesDirectory)

        fun stageAuthStore(uid: String) {
            stageRawAuthStore(serializedContinuityUser(uid))
        }

        fun stageRawAuthStore(userValue: String) {
            authStoreFile.parentFile?.mkdirs()
            authStoreFile.writeText(
                "<map><string name=\"com.google.firebase.auth.FIREBASE_USER\">$userValue</string></map>",
                Charsets.UTF_8,
            )
        }

        fun stageInstallation(fid: String) {
            installationFile.parentFile?.mkdirs()
            installationFile.writeText(
                """{"Fid":"$fid","Status":$STATUS_REGISTERED,"AuthToken":"redacted",""" +
                    """"RefreshToken":"redacted","TokenCreationEpochInSecs":$TOKEN_CREATION_EPOCH,""" +
                    """"ExpiresInSecs":$EXPIRES_IN_SECS}""",
                Charsets.UTF_8,
            )
        }

        fun eraseStagedState() {
            authStoreFile.delete()
            installationFile.delete()
        }

        fun probe(
            snapshot: FirebaseSdkSnapshot?,
            loader: (() -> FirebaseSdkSnapshot)? = null,
        ): FirebaseContinuityProbe = FirebaseContinuityProbe(
                files = FirebaseContinuityProbe.ProbeFiles(
                    authStoreFile = authStoreFile,
                    installationFile = installationFile,
                    reportFile = reportFile,
                ),
            applicationId = APPLICATION_ID,
            persistenceKey = PERSISTENCE_KEY,
            atomicRename = JavaAtomicFileRename,
            sdkSnapshotLoader = loader ?: { snapshot ?: error("no snapshot configured") },
        )

        fun readReport(): FirebaseContinuityProbeReport =
            Json.decodeFromString(reportFile.readText(Charsets.UTF_8))
    }
}

private fun serializedContinuityUser(uid: String): String = buildJsonObject {
    put("type", "com.google.firebase.auth.internal.DefaultFirebaseUser")
    put("cachedTokenState", "token-json-not-inspected")
    put("applicationName", "[DEFAULT]")
    put("anonymous", true)
    put("version", "2")
    putJsonArray("userInfos") {
        add(JsonPrimitive("""{"providerId":"firebase","userId":"$uid"}"""))
    }
}.toString()

private fun continuitySdkSnapshot(uid: String?, fid: String?) = FirebaseSdkSnapshot(
    authUserUid = uid,
    authUserAnonymous = uid?.let { true },
    installationsFid = fid,
    sdkError = null,
)
