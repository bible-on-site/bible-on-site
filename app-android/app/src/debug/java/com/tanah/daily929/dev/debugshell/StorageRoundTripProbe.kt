package com.tanah.daily929.dev.debugshell

import com.tanah.daily929.dev.migration.LegacyAndroidSharedPreferences
import com.tanah.daily929.dev.migration.LegacyReadingState
import com.tanah.daily929.dev.migration.LegacyReadingStateMigration
import java.io.IOException

private const val ROUND_TRIP_VALUE = "contract-shell-roundtrip"
private const val EXPECTED_PEREK_ID = 42
private const val EXPECTED_PEREK_TO_LOAD = 1
private const val EXPECTED_FILE_LABEL = "מבחן קובץ"

private val BOOKMARK_NAMES_FILE_JSON = """{"$EXPECTED_PEREK_ID":"$EXPECTED_FILE_LABEL"}"""
private val LEGACY_PREFERENCES_XML = """
<map>
    <int name="perekToLoad" value="$EXPECTED_PEREK_TO_LOAD" />
    <int name="lastLearntPerek" value="$EXPECTED_PEREK_ID" />
    <string name="bookmarkedPerakim">[$EXPECTED_PEREK_ID]</string>
    <string name="bookmarkedPerekNames">{"$EXPECTED_PEREK_ID":"legacy label"}</string>
</map>
""".trimIndent()

internal class StorageRoundTripProbe(
    private val preferenceStorage: DebugShellPreferenceStorage,
    private val namesFileStorage: DebugShellTextFileStorage,
) {
    fun run(): DebugShellProbeResult = try {
        val preferenceMatched = preferenceRoundTrip()
        val migrationMatched = migrationRoundTrip()
        val passed = preferenceMatched && migrationMatched
        DebugShellProbeResult(
            kind = DebugShellProbeKind.STORAGE_ROUND_TRIP,
            status = if (passed) DebugShellProbeStatus.SUCCESS else DebugShellProbeStatus.FAILURE,
            summary = if (passed) {
                "preference/file storage round-trip and legacy migration read passed"
            } else {
                "storage round-trip shape mismatch"
            },
            details = listOf(
                "preference round-trip ${outcome(preferenceMatched)}",
                "bookmark-names file and migration round-trip ${outcome(migrationMatched)}",
            ),
        )
    } catch (_: IOException) {
        DebugShellProbeResult(
            kind = DebugShellProbeKind.STORAGE_ROUND_TRIP,
            status = DebugShellProbeStatus.FAILURE,
            summary = "storage round-trip I/O failure",
        )
    }

    private fun preferenceRoundTrip(): Boolean {
        preferenceStorage.writeRoundTripValue(ROUND_TRIP_VALUE)
        val roundTripped = try {
            preferenceStorage.readRoundTripValue()
        } finally {
            preferenceStorage.clearRoundTripValue()
        }
        return roundTripped == ROUND_TRIP_VALUE && preferenceStorage.readRoundTripValue() == null
    }

    private fun migrationRoundTrip(): Boolean {
        namesFileStorage.writeText(BOOKMARK_NAMES_FILE_JSON)
        val roundTrippedJson = try {
            namesFileStorage.readText()
        } finally {
            namesFileStorage.delete()
        }
        if (roundTrippedJson != BOOKMARK_NAMES_FILE_JSON) {
            return false
        }
        val preferences = LegacyAndroidSharedPreferences.parse(LEGACY_PREFERENCES_XML)
        val state = LegacyReadingStateMigration.read(preferences, roundTrippedJson)
        return matchesExpectedMigration(state)
    }

    private fun matchesExpectedMigration(state: LegacyReadingState): Boolean =
        state.perekToLoad == EXPECTED_PEREK_TO_LOAD &&
            state.lastLearntPerek == EXPECTED_PEREK_ID &&
            state.bookmarkedPerakim == setOf(EXPECTED_PEREK_ID) &&
            state.bookmarkedPerekNames == mapOf(EXPECTED_PEREK_ID to EXPECTED_FILE_LABEL) &&
            !state.bookmarkNamesRequireFileMigration

    private fun outcome(passed: Boolean): String = if (passed) "matched" else "mismatch"
}
