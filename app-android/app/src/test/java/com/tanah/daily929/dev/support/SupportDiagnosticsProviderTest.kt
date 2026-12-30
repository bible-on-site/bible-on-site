package com.tanah.daily929.dev.support

import java.io.File
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Tests the provider's filesystem boundary on the host. */
class SupportDiagnosticsProviderTest {
    /** Supplies a private cache directory. */
    @get:Rule
    val temporary = TemporaryFolder()

    /** Exposes generated reports but no neighboring files or ungenerated names. */
    @Test
    fun resolvesOnlyGeneratedReports() {
        val cache = temporary.newFolder()
        val directory = checkNotNull(SupportDiagnosticsProvider.directory(cache, hostSymlinkProbe)).apply { mkdir() }
        val file = File(directory, REPORT).apply { writeText("report") }
        File(directory, "unrelated.txt").writeText("other")
        assertEquals(file, SupportDiagnosticsProvider.resolveReport(cache, REPORT, hostSymlinkProbe))
        listOf("", "unrelated.txt", "../$REPORT", "..\\$REPORT", "%2e%2e%2f$REPORT", "/$REPORT").forEach {
            assertNull(SupportDiagnosticsProvider.resolveReport(cache, it, hostSymlinkProbe))
        }
        val generated = "support_diagnostics_19700101_000001.txt"
        assertNull(SupportDiagnosticsProvider.resolveReport(cache, generated, hostSymlinkProbe))
    }

    /** Rejects symlinks even if their visible names match generated reports. */
    @Test
    fun rejectsSymlinkedReportsAndDirectories() {
        val cache = temporary.newFolder()
        val directory = checkNotNull(SupportDiagnosticsProvider.directory(cache, hostSymlinkProbe)).apply { mkdir() }
        val outside = temporary.newFile()
        val link = File(directory, REPORT)
        Files.createSymbolicLink(link.toPath(), outside.toPath())
        assertNull(SupportDiagnosticsProvider.resolveReport(cache, REPORT, hostSymlinkProbe))
        Files.delete(link.toPath())
        Files.delete(directory.toPath())
        val outsideDirectory = temporary.newFolder()
        File(outsideDirectory, REPORT).writeText("private")
        Files.createSymbolicLink(directory.toPath(), outsideDirectory.toPath())
        assertNull(SupportDiagnosticsProvider.resolveReport(cache, REPORT, hostSymlinkProbe))
    }

    private companion object {
        const val REPORT = "support_diagnostics_19700101_000000.txt"
    }
}
