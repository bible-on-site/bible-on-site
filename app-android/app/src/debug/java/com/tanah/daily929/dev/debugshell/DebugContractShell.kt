package com.tanah.daily929.dev.debugshell

internal class DebugContractShell(
    private val signedApiProbe: SignedApiProbe,
    private val bundledContentProbe: BundledContentProbe,
    private val storageRoundTripProbe: StorageRoundTripProbe,
    private val legacyMigrationProbe: LegacyMigrationProbe,
    private val firebaseContinuityProbe: FirebaseContinuityProbe,
    private val contentReferencesProbe: ContentReferencesProbe,
    private val diagnosticsProbe: DiagnosticsProbe,
    private val configurationSnapshot: LayeredConfigurationSnapshot,
) {
    fun run(kind: DebugShellProbeKind): DebugShellProbeResult = when (kind) {
        DebugShellProbeKind.SIGNED_API -> signedApiProbe.run()
        DebugShellProbeKind.BUNDLED_SQLITE -> bundledContentProbe.run()
        DebugShellProbeKind.STORAGE_ROUND_TRIP -> storageRoundTripProbe.run()
        DebugShellProbeKind.LEGACY_MIGRATION -> legacyMigrationProbe.run()
        DebugShellProbeKind.FIREBASE_CONTINUITY -> firebaseContinuityProbe.run()
        DebugShellProbeKind.CONTENT_REFERENCES -> contentReferencesProbe.run()
        DebugShellProbeKind.DIAGNOSTICS_DEGRADATION -> diagnosticsProbe.run()
    }

    fun runAll(): List<DebugShellProbeResult> = DebugShellProbeKind.entries.map(::run)

    fun signedApiEndpoint(): String = configurationSnapshot.apiEndpoint()

    fun configurationEntries(): List<DebugShellConfigurationEntry> = configurationSnapshot.entries()
}
