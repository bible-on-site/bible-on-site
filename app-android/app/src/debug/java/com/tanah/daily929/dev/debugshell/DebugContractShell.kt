package com.tanah.daily929.dev.debugshell

/** The content-side probes of the debug contract shell — bundled data, storage, migration, references. */
internal class DebugContentProbes(
    val bundledContentProbe: BundledContentProbe,
    val storageRoundTripProbe: StorageRoundTripProbe,
    val legacyMigrationProbe: LegacyMigrationProbe,
    val contentReferencesProbe: ContentReferencesProbe,
)

/** The executable probe set of the debug contract shell — one bundle keeps the shell readable. */
internal class DebugShellProbes(
    val signedApiProbe: SignedApiProbe,
    val contentProbes: DebugContentProbes,
    val firebaseContinuityProbe: FirebaseContinuityProbe,
    val diagnosticsProbe: DiagnosticsProbe,
) {
    val bundledContentProbe: BundledContentProbe get() = contentProbes.bundledContentProbe
    val storageRoundTripProbe: StorageRoundTripProbe get() = contentProbes.storageRoundTripProbe
    val legacyMigrationProbe: LegacyMigrationProbe get() = contentProbes.legacyMigrationProbe
    val contentReferencesProbe: ContentReferencesProbe get() = contentProbes.contentReferencesProbe
}

internal class DebugContractShell(
    private val probes: DebugShellProbes,
    private val configurationSnapshot: LayeredConfigurationSnapshot,
) {
    fun run(kind: DebugShellProbeKind): DebugShellProbeResult = when (kind) {
        DebugShellProbeKind.SIGNED_API -> probes.signedApiProbe.run()
        DebugShellProbeKind.BUNDLED_SQLITE -> probes.bundledContentProbe.run()
        DebugShellProbeKind.STORAGE_ROUND_TRIP -> probes.storageRoundTripProbe.run()
        DebugShellProbeKind.LEGACY_MIGRATION -> probes.legacyMigrationProbe.run()
        DebugShellProbeKind.FIREBASE_CONTINUITY -> probes.firebaseContinuityProbe.run()
        DebugShellProbeKind.CONTENT_REFERENCES -> probes.contentReferencesProbe.run()
        DebugShellProbeKind.DIAGNOSTICS_DEGRADATION -> probes.diagnosticsProbe.run()
    }

    fun runAll(): List<DebugShellProbeResult> = DebugShellProbeKind.entries.map(::run)

    fun signedApiEndpoint(): String = configurationSnapshot.apiEndpoint()

    fun configurationEntries(): List<DebugShellConfigurationEntry> = configurationSnapshot.entries()
}
