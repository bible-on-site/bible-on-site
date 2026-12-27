package com.tanah.daily929.dev.support

import com.tanah.daily929.dev.config.AppBuildConfiguration
import com.tanah.daily929.dev.config.AppDeviceKind
import com.tanah.daily929.dev.config.LayeredAppConfiguration
import com.tanah.daily929.dev.migration.LegacyDownloadedContentReferences
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.preferences.InMemoryPreferenceStore
import com.tanah.daily929.dev.reader.perushim.PerushimNotesService
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Verifies that the report contains only allowlisted diagnostic fields and sanitized values. */
class SupportDiagnosticsCollectorTest {
    private val recitationFiles = "recitationFiles"

    /** Supplies private-style files and cache directories. */
    @get:Rule
    val temporary = TemporaryFolder()

    /** The final report redacts a value even if a source did not filter it. */
    @Test
    fun rendersStructuredRedactedReport() {
        val report = SupportDiagnosticsCollector.render(
            app = mapOf("package" to "com.tanah.daily929"),
            device = mapOf("model" to "sample@example.test"),
            storage = mapOf(recitationFiles to 0),
            preferences = mapOf("masoraMenuEnabled" to false),
            events = listOf("event token=sample-secret"),
            timestampMillis = 0,
        )
        listOf(
            "utc=1970-01-01T00:00:00Z",
            "[App]\npackage=com.tanah.daily929",
            "[Device]\nmodel=[REDACTED]",
            "[Storage]\nrecitationFiles=0",
            "[Preferences]\nmasoraMenuEnabled=false",
            "[Recent events]\nevent token=[REDACTED]",
        ).forEach { assertTrue(report.contains(it)) }
    }

    /** Empty or missing storage and event data are reported without exposing absolute paths. */
    @Test
    fun reportsUnavailableStorageAndEmptyEvents() {
        val storage = SupportDiagnosticsCollector.storage(null, null)
        assertEquals(false, storage["filesDirAvailable"])
        assertEquals(false, storage["cacheDirAvailable"])
        assertEquals(0, storage[recitationFiles])
        val report = SupportDiagnosticsCollector.render(emptyMap(), emptyMap(), storage, emptyMap(), emptyList())
        assertTrue(report.contains("[Recent events]\n(none)"))
    }

    /** Reflects actual pack paths but excludes filenames and private preferences. */
    @Test
    fun countsContentAndReadsOnlySafePreferences() {
        val files = temporary.newFolder()
        val cache = temporary.newFolder()
        val recitation = File(files, LegacyDownloadedContentReferences.RECITATION_DIRECTORY)
        assertTrue(recitation.mkdirs())
        File(recitation, "recording.ogg").writeText("")
        File(files, PerushimNotesService.NOTES_DB_NAME).writeText("")
        File(files, PerushimNotesService.REJECTED_MARKER_NAME).writeText("")
        val storage = SupportDiagnosticsCollector.storage(files, cache)
        assertEquals(1, storage[recitationFiles])
        assertEquals(true, storage["recitationDirectoryPresent"])
        assertEquals(1, storage["perushimFiles"])
        assertEquals(true, storage["perushimRejected"])
        assertFalse(storage.toString().contains(files.path))

        val store = InMemoryPreferenceStore()
        assertEquals(
            mapOf(AppPreferences.KEY_MASORA_MENU_ENABLED to false, AppPreferences.KEY_RECITATION_AUTO_SCROLL to true),
            SupportDiagnosticsCollector.preferences(store),
        )
        store.putBoolean(AppPreferences.KEY_MASORA_MENU_ENABLED, true)
        store.putString("user-private", "sample@example.test")
        assertEquals(
            mapOf(AppPreferences.KEY_MASORA_MENU_ENABLED to true, AppPreferences.KEY_RECITATION_AUTO_SCROLL to true),
            SupportDiagnosticsCollector.preferences(store),
        )
    }

    /** Configuration labels do not disclose custom URLs. */
    @Test
    fun classifiesConfigurationWithoutPrintingEndpoints() {
        fun configuration(override: String? = null) = LayeredAppConfiguration(
            AppBuildConfiguration.DEBUG,
            AppDeviceKind.VIRTUAL,
            packagedValueReader = { override },
            environment = { null },
        )
        assertEquals("development", SupportDiagnosticsCollector.environment(configuration()))
        assertEquals("custom", SupportDiagnosticsCollector.environment(configuration("https://example.test/path")))
        assertEquals(
            "production",
            SupportDiagnosticsCollector.environment(configuration(LayeredAppConfiguration.PRODUCTION_API_URL)),
        )
    }

    /** Configuration lookup can emit diagnostics without changing the current export's event history. */
    @Test
    fun snapshotsEventsBeforeConfigurationLookup() {
        val buffer = SupportLogBuffer(capacity = 1)
        buffer.append("prior runtime event", 0)
        val beforeExport = buffer.snapshot()
        val configuration = LayeredAppConfiguration(
            AppBuildConfiguration.DEBUG,
            AppDeviceKind.VIRTUAL,
            packagedValueReader = {
                buffer.append("packaged-config.read-trimmed detail=asset-unreadable", 0)
                null
            },
            environment = { null },
        )
        val report = SupportDiagnosticsCollector.collect(configuration, buffer) { environment, events ->
            assertEquals(beforeExport, events)
            SupportDiagnosticsCollector.render(
                mapOf("environment" to environment),
                emptyMap(),
                emptyMap(),
                emptyMap(),
                events,
            )
        }
        assertTrue(report.contains("prior runtime event"))
        assertFalse(report.contains("asset-unreadable"))
        assertTrue(buffer.snapshot().single().contains("asset-unreadable"))
    }
}
