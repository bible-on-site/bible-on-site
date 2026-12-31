package com.tanah.daily929.dev.debugshell

import com.tanah.daily929.dev.content.AtomicFileRename
import com.tanah.daily929.dev.migration.LegacyAndroidSharedPreferences
import com.tanah.daily929.dev.migration.LegacyReadingState
import com.tanah.daily929.dev.migration.LegacyReadingStateMigration
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.preferences.PreferenceKeyValueStore
import java.io.File
import java.io.IOException
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

private const val REPORT_SCHEMA_VERSION = 1
private const val REPORT_PROBE_NAME = "legacy-migration"
private const val STATUS_SUCCESS = "success"
private const val STATUS_UNSTAGED = "unstaged"
private const val STATUS_FAILURE = "failure"
private const val REPORT_DIRECTORY = "debug-contract-shell"
private const val REPORT_FILE_NAME = "legacy-migration-probe-report.json"
private const val BOOKMARK_NAMES_FILE_NAME = "bookmarked-perek-names.json"
private const val SHARED_PREFERENCES_DIRECTORY = "shared_prefs"
private const val HYPHEN_MASK_OPTION = "hyphen"
private const val HEH_MASK_OPTION = "heh"
private const val ASIS_MASK_OPTION = "asis"
private const val EFFECTS_VOLUME_KEY = "effectsVolume"
private const val EFFECTS_VOLUME_DEFAULT = 1.0

/** Machine-readable state emitted by the debug-only legacy migration probe. */
@Serializable
internal data class LegacyMigrationProbeReport(
    val schemaVersion: Int,
    val probe: String,
    val status: String,
    val applicationId: String,
    val preferencesFile: String,
    val bookmarkNamesFile: String,
    val preferencesFilePresent: Boolean,
    val bookmarkNamesFilePresent: Boolean,
    val state: LegacyMigrationProbeState? = null,
    val adoptedPreferences: AdoptedPreferencesProbeState? = null,
    val error: String? = null,
)

/**
 * The durable-state dimensions AC-1 pins beyond the migration slice, read
 * through the native typed preference surface over the live default store.
 * In the harness namespace the live store plays exactly the role the
 * production `<applicationId>_preferences` file plays across the real
 * in-place upgrade, so these values are the adoptive continuity evidence.
 */
@Serializable
internal data class AdoptedPreferencesProbeState(
    val fontFactor: Double,
    val pasukFontPercent: Double,
    val perushFontPercent: Double,
    val articleFontPercent: Double,
    val readingLetterSpacing: Double,
    val divineNameMaskingEnabled: Boolean,
    val divineNameMaskElohim: String,
    val divineNameMaskElohimCustom: String,
    val divineNameMaskYhwh: String,
    val divineNameMaskYhwhCustom: String,
    val divineNameMaskEl: String,
    val divineNameMaskShaddai: String,
    val divineNameMaskShaddaiCustom: String,
    val recitationSpeed: Double,
    val recitationVolume: Double,
    val lessonsVolume: Double,
    val effectsVolume: Double,
    val recitationVersePauseMs: Int,
    val recitationAutoScroll: Boolean,
)

/** First-slice migration values included in the machine-readable probe report. */
@Serializable
internal data class LegacyMigrationProbeState(
    val perekToLoad: Int,
    val lastLearntPerek: Int?,
    val bookmarkedPerakim: List<Int>,
    val bookmarkedPerekNames: Map<String, String>,
    val bookmarkNamesRequireFileMigration: Boolean,
)

/**
 * Reads staged MAUI files without mutating them and writes a compact debug-only
 * report for the upgrade harness. The probe is intentionally inert in the
 * internal and production lanes.
 */
internal class LegacyMigrationProbe(
    private val legacyPreferencesFile: File,
    private val bookmarkNamesFile: File,
    private val reportFile: File,
    private val applicationId: String,
    private val atomicRename: AtomicFileRename,
    private val liveStore: PreferenceKeyValueStore? = null,
) {
    fun run(): DebugShellProbeResult {
        val report = createReport()
        return try {
            writeReport(report)
            resultFor(report)
        } catch (_: IOException) {
            DebugShellProbeResult(
                kind = DebugShellProbeKind.LEGACY_MIGRATION,
                status = DebugShellProbeStatus.FAILURE,
                summary = "legacy migration probe report write failed",
            )
        }
    }

    private fun createReport(): LegacyMigrationProbeReport = try {
        if (!legacyPreferencesFile.isFile) {
            report(status = STATUS_UNSTAGED, state = null, error = "legacy preferences file is not staged")
        } else {
            val preferencesXml = legacyPreferencesFile.readText(Charsets.UTF_8)
            val namesJson = if (bookmarkNamesFile.isFile) bookmarkNamesFile.readText(Charsets.UTF_8) else null
            val state = LegacyReadingStateMigration.read(
                preferences = LegacyAndroidSharedPreferences.parse(preferencesXml),
                bookmarkNamesFileJson = namesJson,
            )
            report(status = STATUS_SUCCESS, state = probeState(state), error = null)
        }
    } catch (error: IOException) {
        report(status = STATUS_FAILURE, state = null, error = error::class.simpleName ?: "IOException")
    }

    private fun probeState(state: LegacyReadingState) = LegacyMigrationProbeState(
        perekToLoad = state.perekToLoad,
        lastLearntPerek = state.lastLearntPerek,
        bookmarkedPerakim = state.bookmarkedPerakim.sorted(),
        bookmarkedPerekNames = state.bookmarkedPerekNames.entries
            .sortedBy { entry -> entry.key }
            .associate { entry -> entry.key.toString() to entry.value },
        bookmarkNamesRequireFileMigration = state.bookmarkNamesRequireFileMigration,
    )

    private fun report(
        status: String,
        state: LegacyMigrationProbeState?,
        error: String?,
    ) = LegacyMigrationProbeReport(
        schemaVersion = REPORT_SCHEMA_VERSION,
        probe = REPORT_PROBE_NAME,
        status = status,
        applicationId = applicationId,
        preferencesFile = PREFERENCE_RELATIVE_PATH,
        bookmarkNamesFile = BOOKMARK_NAMES_RELATIVE_PATH,
        preferencesFilePresent = legacyPreferencesFile.isFile,
        bookmarkNamesFilePresent = bookmarkNamesFile.isFile,
        state = state,
        adoptedPreferences = liveStore?.let { readAdoptedPreferences(it) },
        error = error,
    )

    /**
     * Reads the durable-state dimensions through the real typed surface. The
     * null-file construction keeps the probe read-only: legacy bookmark-name
     * migration is impossible without the file, so adoption never writes.
     */
    private fun readAdoptedPreferences(store: PreferenceKeyValueStore): AdoptedPreferencesProbeState {
        val preferences = AppPreferences(store)
        return AdoptedPreferencesProbeState(
            fontFactor = preferences.fontFactor,
            pasukFontPercent = preferences.pasukFontPercent,
            perushFontPercent = preferences.perushFontPercent,
            articleFontPercent = preferences.articleFontPercent,
            readingLetterSpacing = preferences.readingLetterSpacing,
            divineNameMaskingEnabled = preferences.divineNameMaskingEnabled,
            divineNameMaskElohim = preferences.divineNameMaskOption(
                AppPreferences.KEY_MASK_ELOHIM, HYPHEN_MASK_OPTION,
            ),
            divineNameMaskElohimCustom = preferences.divineNameMaskCustom(AppPreferences.KEY_MASK_ELOHIM_CUSTOM),
            divineNameMaskYhwh = preferences.divineNameMaskOption(
                AppPreferences.KEY_MASK_YHWH, HEH_MASK_OPTION,
            ),
            divineNameMaskYhwhCustom = preferences.divineNameMaskCustom(AppPreferences.KEY_MASK_YHWH_CUSTOM),
            divineNameMaskEl = preferences.divineNameMaskOption(
                AppPreferences.KEY_MASK_EL, HYPHEN_MASK_OPTION,
            ),
            divineNameMaskShaddai = preferences.divineNameMaskOption(
                AppPreferences.KEY_MASK_SHADDAI, ASIS_MASK_OPTION,
            ),
            divineNameMaskShaddaiCustom = preferences.divineNameMaskCustom(AppPreferences.KEY_MASK_SHADDAI_CUSTOM),
            recitationSpeed = preferences.recitationSpeed,
            recitationVolume = preferences.recitationVolume,
            lessonsVolume = preferences.lessonsVolume,
            effectsVolume = store.getDouble(EFFECTS_VOLUME_KEY, EFFECTS_VOLUME_DEFAULT),
            recitationVersePauseMs = preferences.recitationVersePauseMs,
            recitationAutoScroll = preferences.recitationAutoScroll,
        )
    }

    /**
     * Writes the report to a temporary sibling and atomically renames it over
     * the report path, so existence of the report file on the host-side poll
     * is a reliable readiness signal rather than a partially written file.
     */
    private fun writeReport(report: LegacyMigrationProbeReport) {
        val parent = reportFile.parentFile
        if (parent != null && !parent.isDirectory && !parent.mkdirs()) {
            throw IOException("Could not create legacy migration report directory")
        }
        val temporary = File(parent, ".${reportFile.name}.tmp")
        try {
            temporary.outputStream().use { output ->
                output.write(Json.encodeToString(report).toByteArray(Charsets.UTF_8))
                output.fd.sync()
            }
            atomicRename.rename(temporary, reportFile)
        } finally {
            if (temporary.isFile && !temporary.delete()) {
                temporary.deleteOnExit()
            }
        }
    }

    private fun resultFor(report: LegacyMigrationProbeReport): DebugShellProbeResult {
        val state = report.state
        val status = when (report.status) {
            STATUS_SUCCESS -> DebugShellProbeStatus.SUCCESS
            STATUS_UNSTAGED -> DebugShellProbeStatus.DEGRADED
            else -> DebugShellProbeStatus.FAILURE
        }
        val summary = when {
            report.status == STATUS_SUCCESS && state != null ->
                "legacy migration read completed; bookmarks=${state.bookmarkedPerakim.size}; " +
                    "names=${state.bookmarkedPerekNames.size}; fileMigration=${state.bookmarkNamesRequireFileMigration}"
            report.status == STATUS_UNSTAGED -> "legacy migration input is not staged"
            else -> "legacy migration probe failed: ${report.error ?: "unknown"}"
        }
        return DebugShellProbeResult(
            kind = DebugShellProbeKind.LEGACY_MIGRATION,
            status = status,
            summary = summary,
            details = listOf("machine report: $REPORT_RELATIVE_PATH"),
        )
    }

    companion object {
        const val PREFERENCE_RELATIVE_PATH =
            "$SHARED_PREFERENCES_DIRECTORY/${LegacyAndroidSharedPreferences.PRODUCTION_DEFAULT_FILE_NAME}"
        const val BOOKMARK_NAMES_RELATIVE_PATH = "files/$BOOKMARK_NAMES_FILE_NAME"
        const val REPORT_RELATIVE_PATH = "files/$REPORT_DIRECTORY/$REPORT_FILE_NAME"

        fun legacyPreferencesFile(applicationDataDirectory: File): File =
            File(File(applicationDataDirectory, SHARED_PREFERENCES_DIRECTORY),
                LegacyAndroidSharedPreferences.PRODUCTION_DEFAULT_FILE_NAME)

        fun bookmarkNamesFile(filesDirectory: File): File = File(filesDirectory, BOOKMARK_NAMES_FILE_NAME)

        fun reportFile(filesDirectory: File): File =
            File(File(filesDirectory, REPORT_DIRECTORY), REPORT_FILE_NAME)
    }
}
