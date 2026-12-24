package com.tanah.daily929.dev.debugshell

import com.tanah.daily929.dev.content.AtomicFileRename
import com.tanah.daily929.dev.migration.FirebasePersistenceContract
import com.tanah.daily929.dev.migration.LegacyFirebaseAuthStore
import com.tanah.daily929.dev.migration.LegacyFirebaseAuthStoreState
import com.tanah.daily929.dev.migration.LegacyPersistedInstallation
import com.tanah.daily929.dev.migration.LegacyPersistedInstallationState
import java.io.File
import java.io.IOException
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

private const val REPORT_SCHEMA_VERSION = 2
private const val REPORT_PROBE_NAME = "firebase-continuity"
private const val STATUS_SUCCESS = "success"
private const val STATUS_FAILURE = "failure"
private const val REPORT_DIRECTORY = "debug-contract-shell"
private const val REPORT_FILE_NAME = "firebase-continuity-probe-report.json"
private const val SHARED_PREFERENCES_DIRECTORY = "shared_prefs"
private const val FILES_DIRECTORY = "files"

/** Machine-readable state emitted by the debug-only Firebase continuity probe. */
@Serializable
internal data class FirebaseContinuityProbeReport(
    val schemaVersion: Int,
    val probe: String,
    val status: String,
    val applicationId: String,
    val persistenceKey: String,
    val authStoreFile: String,
    val installationFile: String,
    val preUpgrade: FirebaseContinuityPreUpgradeState,
    val postInit: FirebaseContinuityPostInitState,
    val verdicts: FirebaseContinuityVerdicts,
    val error: String? = null,
)

/** Pre-upgrade on-disk reads, captured before any Firebase initialization mutates state. */
@Serializable
internal data class FirebaseContinuityPreUpgradeState(
    val authStorePresent: Boolean,
    val authClassification: String,
    val authUid: String?,
    val authAnonymous: Boolean?,
    val installationPresent: Boolean,
    val fid: String?,
    val fidRegistered: Boolean?,
)

/** Post-initialization SDK observations. */
@Serializable
internal data class FirebaseContinuityPostInitState(
    val sdkAuthUid: String?,
    val sdkAuthAnonymous: Boolean?,
    val sdkFid: String?,
    val sdkError: String?,
    val firestoreUserServerReadOutcome: String? = null,
    val firestoreUserDocumentExists: Boolean? = null,
)

/**
 * Proves Firebase identity continuity across an in-place upgrade. The probe first
 * reads the SDK-owned persistence files directly from disk — before any Firebase
 * initialization can mutate them — and only then invokes the injected SDK seam,
 * so the report always separates donor-written state from post-upgrade SDK reads.
 * The probe never signs in and never writes to any Firebase-owned file.
 */
internal class FirebaseContinuityProbe(
    private val files: ProbeFiles,
    private val applicationId: String,
    private val persistenceKey: String,
    private val atomicRename: AtomicFileRename,
    private val sdkSnapshotLoader: () -> FirebaseSdkSnapshot,
) {
    /** The probe-owned file locations — the donor auth store, the installation file, and the report target. */
    internal data class ProbeFiles(
        val authStoreFile: File,
        val installationFile: File,
        val reportFile: File,
    )

    fun run(): DebugShellProbeResult {
        val preUpgrade = readPreUpgradeState()
        val snapshot = runCatching(sdkSnapshotLoader).getOrElse { error ->
            FirebaseSdkSnapshot(
                authUserUid = null,
                authUserAnonymous = null,
                installationsFid = null,
                sdkError = error::class.simpleName ?: "sdk failure",
            )
        }
        val report = createReport(preUpgrade, snapshot)
        return try {
            writeReport(report)
            resultFor(report)
        } catch (_: IOException) {
            DebugShellProbeResult(
                kind = DebugShellProbeKind.FIREBASE_CONTINUITY,
                status = DebugShellProbeStatus.FAILURE,
                summary = "firebase continuity probe report write failed",
            )
        }
    }

    private fun readPreUpgradeState(): FirebaseContinuityPreUpgradeState {
        val authState = LegacyFirebaseAuthStore.readStoreXml(
            if (files.authStoreFile.isFile) files.authStoreFile.readText(Charsets.UTF_8) else null,
        )
        val installationState = LegacyPersistedInstallation.read(
            if (files.installationFile.isFile) files.installationFile.readText(Charsets.UTF_8) else null,
        )
        return FirebaseContinuityPreUpgradeState(
            authStorePresent = files.authStoreFile.isFile,
            authClassification = classificationOf(authState),
            authUid = (authState as? LegacyFirebaseAuthStoreState.PlaintextUser)?.uid,
            authAnonymous = (authState as? LegacyFirebaseAuthStoreState.PlaintextUser)?.anonymous,
            installationPresent = files.installationFile.isFile,
            fid = (installationState as? LegacyPersistedInstallationState.PersistedInstallation)?.fid,
            fidRegistered = (installationState as? LegacyPersistedInstallationState.PersistedInstallation)?.registered,
        )
    }

    private fun classificationOf(state: LegacyFirebaseAuthStoreState): String = when (state) {
        LegacyFirebaseAuthStoreState.Absent -> "absent"
        LegacyFirebaseAuthStoreState.Encrypted -> "encrypted"
        LegacyFirebaseAuthStoreState.Malformed -> "malformed"
        is LegacyFirebaseAuthStoreState.PlaintextUser -> "plaintext"
    }

    private fun createReport(
        preUpgrade: FirebaseContinuityPreUpgradeState,
        snapshot: FirebaseSdkSnapshot,
    ): FirebaseContinuityProbeReport = FirebaseContinuityProbeReport(
        schemaVersion = REPORT_SCHEMA_VERSION,
        probe = REPORT_PROBE_NAME,
        status = if (snapshot.sdkError == null) STATUS_SUCCESS else STATUS_FAILURE,
        applicationId = applicationId,
        persistenceKey = persistenceKey,
        authStoreFile = authStoreReportPath(),
        installationFile = installationReportPath(),
        preUpgrade = preUpgrade,
        postInit = FirebaseContinuityPostInitState(
            sdkAuthUid = snapshot.authUserUid,
            sdkAuthAnonymous = snapshot.authUserAnonymous,
            sdkFid = snapshot.installationsFid,
            sdkError = snapshot.sdkError,
            firestoreUserServerReadOutcome = snapshot.firestoreUserServerReadOutcome,
            firestoreUserDocumentExists = snapshot.firestoreUserDocumentExists,
        ),
        verdicts = FirebaseContinuityVerdicts.derive(
            preUpgradeUid = preUpgrade.authUid,
            preUpgradeClassification = preUpgrade.authClassification,
            preUpgradeFid = preUpgrade.fid,
            snapshot = snapshot,
        ),
        error = snapshot.sdkError,
    )

    private fun authStoreReportPath(): String =
        "$SHARED_PREFERENCES_DIRECTORY/" + FirebasePersistenceContract.authStoreFileName(persistenceKey)

    private fun installationReportPath(): String =
        "$FILES_DIRECTORY/" + FirebasePersistenceContract.installationFileName(persistenceKey)

    private fun writeReport(report: FirebaseContinuityProbeReport) {
        val parent = files.reportFile.parentFile
        if (parent != null && !parent.isDirectory && !parent.mkdirs()) {
            throw IOException("Could not create firebase continuity report directory")
        }
        val temporary = File(parent, ".${files.reportFile.name}.tmp")
        try {
            temporary.outputStream().use { output ->
                output.write(Json.encodeToString(report).toByteArray(Charsets.UTF_8))
                output.fd.sync()
            }
            atomicRename.rename(temporary, files.reportFile)
        } finally {
            if (temporary.isFile && !temporary.delete()) {
                temporary.deleteOnExit()
            }
        }
    }

    private fun resultFor(report: FirebaseContinuityProbeReport): DebugShellProbeResult {
        val verdicts = report.verdicts
        val status = when {
            report.status != STATUS_SUCCESS -> DebugShellProbeStatus.FAILURE
            verdicts.preUpgradeUserPresent && !verdicts.plaintextUidSurvivedInSdk -> DebugShellProbeStatus.DEGRADED
            else -> DebugShellProbeStatus.SUCCESS
        }
        val summary = "uid survived=${verdicts.plaintextUidSurvivedInSdk}; " +
            "fid survived=${verdicts.fidSurvivedInSdk}; classification=${verdicts.authStoreClassified}"
        return DebugShellProbeResult(
            kind = DebugShellProbeKind.FIREBASE_CONTINUITY,
            status = status,
            summary = summary,
            details = listOf("machine report: $REPORT_RELATIVE_PATH"),
        )
    }

    companion object {
        const val REPORT_RELATIVE_PATH = "$FILES_DIRECTORY/$REPORT_DIRECTORY/$REPORT_FILE_NAME"

        /** Resolves the on-disk auth store for one persistence key under the app sandbox. */
        fun authStoreFile(applicationDataDirectory: File, persistenceKey: String): File =
            File(
                File(applicationDataDirectory, SHARED_PREFERENCES_DIRECTORY),
                FirebasePersistenceContract.authStoreFileName(persistenceKey),
            )

        /** Resolves the on-disk installations document for one persistence key. */
        fun installationFile(filesDirectory: File, persistenceKey: String): File =
            File(
                filesDirectory,
                FirebasePersistenceContract.installationFileName(persistenceKey),
            )

        /** Resolves the machine-readable report path the upgrade harness polls. */
        fun reportFile(filesDirectory: File): File =
            File(File(filesDirectory, REPORT_DIRECTORY), REPORT_FILE_NAME)
    }
}
