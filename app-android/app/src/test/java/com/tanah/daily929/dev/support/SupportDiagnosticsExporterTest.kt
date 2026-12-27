package com.tanah.daily929.dev.support

import java.io.File
import java.io.IOException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Exercises the report write and share boundary without an Android activity. */
class SupportDiagnosticsExporterTest {
    /** Supplies a private cache directory. */
    @get:Rule
    val temporary = TemporaryFolder()

    /** Shares only sanitized text and preserves the five newest generated reports. */
    @Test
    fun writesRedactedReportAndPrunesOlderReports() {
        val cache = temporary.newFolder()
        val directory = checkNotNull(SupportDiagnosticsProvider.directory(cache, hostSymlinkProbe)).apply { mkdir() }
        val unrelated = File(directory, "unrelated.txt").apply { writeText("keep") }
        repeat(7) { index ->
            SupportDiagnosticsExporter.export(
                { cache },
                { "secret=sample" },
                hostSymlinkProbe,
                index * 1_000L,
            ) { file, text ->
                assertEquals("support_diagnostics_19700101_00000$index.txt", file.name)
                assertEquals("secret=[REDACTED]", text)
                assertEquals(text, file.readText())
            }.getOrThrow()
        }
        assertEquals(
            (2..6).map { "support_diagnostics_19700101_00000$it.txt" },
            directory.list().orEmpty().filter { SupportDiagnosticsProvider.reportName.matches(it) }.sorted(),
        )
        assertTrue(unrelated.isFile)
    }

    /** An empty payload remains readable and a launcher failure is returned. */
    @Test
    fun returnsLauncherFailureForEmptyReport() {
        val cache = temporary.newFolder()
        val failure = IllegalStateException("No share activity")
        val result = SupportDiagnosticsExporter.export({ cache }, { "" }, hostSymlinkProbe, 0) { file, text ->
            assertEquals("", text)
            assertEquals("", file.readText())
            throw failure
        }
        assertSame(failure, result.exceptionOrNull())
    }

    /** Does not share if the cache is unwritable or collection fails. */
    @Test
    fun returnsWriteOrCollectionFailure() {
        val blocked = temporary.newFile()
        val result = SupportDiagnosticsExporter.export({ blocked }, { "report" }, hostSymlinkProbe, 0) { _, _ ->
            error("An unwritten report must not be shared")
        }
        assertTrue(result.exceptionOrNull() is IOException)
        val failure = IOException("Collection failed")
        val collectionResult = SupportDiagnosticsExporter.export(
            { blocked },
            { throw failure },
            hostSymlinkProbe,
            0,
        ) { _, _ ->
            error("A missing report must not be shared")
        }
        assertSame(failure, collectionResult.exceptionOrNull())
    }
}
