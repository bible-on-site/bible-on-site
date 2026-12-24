package com.tanah.daily929.dev.debugshell

import com.tanah.daily929.dev.content.BundledContentDatabase
import com.tanah.daily929.dev.content.BundledContentDatabaseContract

internal enum class DebugShellProbeKind(val logLabel: String) {
    SIGNED_API("signed-api"),
    BUNDLED_SQLITE("bundled-sqlite"),
    STORAGE_ROUND_TRIP("storage-round-trip"),
    LEGACY_MIGRATION("legacy-migration"),
    FIREBASE_CONTINUITY("firebase-continuity"),
    CONTENT_REFERENCES("content-references"),
    DIAGNOSTICS_DEGRADATION("diagnostics-degradation"),
}

internal enum class DebugShellProbeStatus {
    SUCCESS,
    DEGRADED,
    FAILURE,
}

internal data class DebugShellProbeResult(
    val kind: DebugShellProbeKind,
    val status: DebugShellProbeStatus,
    val summary: String,
    val details: List<String> = emptyList(),
) {
    fun render(): String = buildString {
        append(kind.logLabel)
        append(' ')
        append(status.name.lowercase())
        append(": ")
        append(summary)
        for (detail in details) {
            append('\n')
            append("  - ")
            append(detail)
        }
    }
}

internal data class DebugShellConfigurationEntry(
    val label: String,
    val value: String,
)

internal data class DebugShellApplicationMetadata(
    val applicationId: String,
    val buildType: String,
    val versionName: String,
    val versionCode: Int,
)

internal fun interface StarterRevisionProbe {
    fun execute(): String?
}

internal fun interface DebugContentDatabaseFactory {
    fun create(contract: BundledContentDatabaseContract): BundledContentDatabase
}
