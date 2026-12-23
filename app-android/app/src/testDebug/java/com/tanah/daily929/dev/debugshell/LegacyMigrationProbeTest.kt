package com.tanah.daily929.dev.debugshell

import com.tanah.daily929.dev.content.AtomicFileRename
import com.tanah.daily929.dev.content.JavaAtomicFileRename
import com.tanah.daily929.dev.content.withTemporaryDirectory
import com.tanah.daily929.dev.migration.MigrationFixtureResources
import java.io.File
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.json.Json
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private const val APPLICATION_ID = "com.tanah.daily929.dev"
private const val LAST_LEARNT_PEREK_ID = 42
private const val CURRENT_PREFERENCES_FIXTURE = "maui-shared-preferences.current.xml"
private const val LEGACY_PREFERENCES_FIXTURE = "maui-shared-preferences.legacy.xml"
private const val CURRENT_NAMES_FIXTURE = "bookmarked-perek-names.current.json"
private const val CORRUPT_NAMES_FIXTURE = "bookmarked-perek-names.corrupt.json"
private const val REPORT_STATUS_SUCCESS = "success"

/** Host coverage for the debug-only staged legacy migration probe. */
class LegacyMigrationProbeTest {
    /** Verifies the file-backed golden shape produces a complete machine-readable report. */
    @Test
    fun probeReportsCurrentFileBackedGoldenState() = withHarnessFiles { files ->
        files.stagePreferences(CURRENT_PREFERENCES_FIXTURE)
        files.stageBookmarkNames(CURRENT_NAMES_FIXTURE)

        val result = files.probe().run()
        val report = files.readReport()

        assertEquals(DebugShellProbeStatus.SUCCESS, result.status)
        assertEquals(REPORT_STATUS_SUCCESS, report.status)
        assertEquals(APPLICATION_ID, report.applicationId)
        assertTrue(report.preferencesFilePresent)
        assertTrue(report.bookmarkNamesFilePresent)
        assertEquals(1, report.state?.perekToLoad)
        assertEquals(LAST_LEARNT_PEREK_ID, report.state?.lastLearntPerek)
        assertEquals(listOf(2, LAST_LEARNT_PEREK_ID), report.state?.bookmarkedPerakim)
        assertEquals(expectedBookmarkNames, report.state?.bookmarkedPerekNames)
        assertEquals(false, report.state?.bookmarkNamesRequireFileMigration)
    }

    /** Verifies the legacy preference-only shape is reported as requiring file migration. */
    @Test
    fun probeReportsLegacyPreferenceNamesMigrationState() = withHarnessFiles { files ->
        files.stagePreferences(LEGACY_PREFERENCES_FIXTURE)

        val result = files.probe().run()
        val report = files.readReport()

        assertEquals(DebugShellProbeStatus.SUCCESS, result.status)
        assertFalse(report.bookmarkNamesFilePresent)
        assertEquals(expectedBookmarkNames, report.state?.bookmarkedPerekNames)
        assertEquals(true, report.state?.bookmarkNamesRequireFileMigration)
    }

    /** Verifies a corrupt existing names file does not fall back to the legacy preference value. */
    @Test
    fun probeReportsCorruptNamesFileWithoutFallback() = withHarnessFiles { files ->
        files.stagePreferences(LEGACY_PREFERENCES_FIXTURE)
        files.stageBookmarkNames(CORRUPT_NAMES_FIXTURE)

        val result = files.probe().run()
        val report = files.readReport()

        assertEquals(DebugShellProbeStatus.SUCCESS, result.status)
        assertEquals(emptyMap<String, String>(), report.state?.bookmarkedPerekNames)
        assertEquals(false, report.state?.bookmarkNamesRequireFileMigration)
    }

    /** Verifies an unstaged input is explicit instead of a false successful migration proof. */
    @Test
    fun probeReportsUnstagedInput() = withHarnessFiles { files ->
        val result = files.probe().run()
        val report = files.readReport()

        assertEquals(DebugShellProbeStatus.DEGRADED, result.status)
        assertEquals("unstaged", report.status)
        assertFalse(report.preferencesFilePresent)
        assertNull(report.state)
    }

    /** Verifies the report appears at its path only through a complete write then an atomic rename. */
    @Test
    fun probePublishesReportAtomicallyAfterCompleteWrite() = withHarnessFiles { files ->
        files.stagePreferences(CURRENT_PREFERENCES_FIXTURE)
        files.stageBookmarkNames(CURRENT_NAMES_FIXTURE)
        val renameRecorder = RecordingAtomicRename()

        files.probe(atomicRename = renameRecorder).run()
        val report = files.readReport()

        assertEquals(1, renameRecorder.invocations)
        assertArrayEquals(
            "the renamed temporary already carried the complete report bytes",
            renameRecorder.sourceBytesAtRename,
            files.rawReportBytes(),
        )
        assertEquals(REPORT_STATUS_SUCCESS, Json.decodeFromString<LegacyMigrationProbeReport>(
            renameRecorder.sourceBytesAtRename!!.toString(Charsets.UTF_8),
        ).status)
        assertTrue(renameRecorder.destinationMissingAtRename)
        assertFalse("no temporary sibling may survive the rename", files.temporaryReportSibling().exists())
        assertEquals(REPORT_STATUS_SUCCESS, report.status)
    }

    private fun withHarnessFiles(test: (HarnessFiles) -> Unit) = withTemporaryDirectory { directory ->
        test(HarnessFiles(directory))
    }

    private class HarnessFiles(rootDirectory: File) {
        private val dataDirectory = File(rootDirectory, "data")
        private val filesDirectory = File(rootDirectory, "files")
        private val preferencesFile = LegacyMigrationProbe.legacyPreferencesFile(dataDirectory)
        private val bookmarkNamesFile = LegacyMigrationProbe.bookmarkNamesFile(filesDirectory)
        private val reportFile = LegacyMigrationProbe.reportFile(filesDirectory)

        fun stagePreferences(fixture: String) = writeFixture(preferencesFile, fixture)

        fun stageBookmarkNames(fixture: String) = writeFixture(bookmarkNamesFile, fixture)

        fun probe(atomicRename: AtomicFileRename = JavaAtomicFileRename): LegacyMigrationProbe =
            LegacyMigrationProbe(
                legacyPreferencesFile = preferencesFile,
                bookmarkNamesFile = bookmarkNamesFile,
                reportFile = reportFile,
                applicationId = APPLICATION_ID,
                atomicRename = atomicRename,
            )

        fun readReport(): LegacyMigrationProbeReport =
            Json.decodeFromString(reportFile.readText(Charsets.UTF_8))

        fun rawReportBytes(): ByteArray = reportFile.readBytes()

        fun temporaryReportSibling(): File = File(reportFile.parentFile, ".${reportFile.name}.tmp")

        private fun writeFixture(file: File, fixture: String) {
            file.parentFile?.mkdirs()
            file.writeBytes(MigrationFixtureResources.bytes(fixture))
        }
    }

    /** Records the rename boundary state before delegating to the host atomic rename edge. */
    private class RecordingAtomicRename : AtomicFileRename {
        var invocations = 0
        var sourceBytesAtRename: ByteArray? = null
        var destinationMissingAtRename = false

        override fun rename(source: File, destination: File) {
            invocations += 1
            sourceBytesAtRename = source.readBytes()
            destinationMissingAtRename = !destination.exists()
            JavaAtomicFileRename.rename(source, destination)
        }
    }

    private val expectedBookmarkNames = mapOf(
        "2" to "מדורת & \"quoted\" <tag>",
        "42" to "בראשית י א",
    )
}
