package com.tanah.daily929.dev.debugshell

import com.tanah.daily929.dev.content.PackagedBinarySource
import com.tanah.daily929.dev.content.withTemporaryDirectory
import java.io.File
import java.io.IOException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

private const val PACKAGE_FILE_NAME = "package.sqlite"
private const val EXPECTED_ROWS_SUMMARY = "rows=1"
private const val EXPECTED_FIRST_COMMENTARY = "first=תרגום"
private const val EXPECTED_FINGERPRINT = "fingerprint=1700000000"
private const val UPDATED_BUILD_TIMESTAMP = "1700000001"
private const val UPDATED_EXPECTED_FINGERPRINT = "fingerprint=1700000001"

/** Host coverage for the debug shell's bundled-SQLite read interaction layer. */
class BundledContentProbeTest {
    /** Verifies the probe adopts, validates, and reads the packaged catalog through the real contract classes. */
    @Test
    fun bundledSqliteProbeReadsValidCatalog() = withTemporaryDirectory { directory ->
        val packageFile = File(directory, PACKAGE_FILE_NAME)
        createCatalogFixture(packageFile)
        val probe = BundledContentProbe(
            databaseFactory = catalogDatabaseFactory(packageFile, File(directory, "work")),
        )

        val result = probe.run()

        assertEquals(DebugShellProbeStatus.SUCCESS, result.status)
        assertTrue(result.summary.contains(EXPECTED_ROWS_SUMMARY))
        assertTrue(result.summary.contains(EXPECTED_FIRST_COMMENTARY))
        assertTrue(result.summary.contains(EXPECTED_FINGERPRINT))
    }

    /** Verifies null version trust compares regenerated packaged bytes and adopts their new fingerprint. */
    @Test
    fun bundledSqliteProbeAdoptsChangedPackagedCatalogWithPreservedWorkingDirectory() {
        withTemporaryDirectory { directory ->
            val packageFile = File(directory, PACKAGE_FILE_NAME)
            val workingDirectory = File(directory, "work")
            createCatalogFixture(packageFile)
            val probe = BundledContentProbe(
                databaseFactory = catalogDatabaseFactory(packageFile, workingDirectory, sourceVersion = null),
            )

            val firstResult = probe.run()

            assertEquals(DebugShellProbeStatus.SUCCESS, firstResult.status)
            assertTrue(firstResult.summary.contains(EXPECTED_FINGERPRINT))

            createCatalogFixture(packageFile, buildTimestamp = UPDATED_BUILD_TIMESTAMP)
            val secondResult = probe.run()

            assertEquals(DebugShellProbeStatus.SUCCESS, secondResult.status)
            assertTrue(secondResult.summary.contains(UPDATED_EXPECTED_FINGERPRINT))
            assertFalse(secondResult.summary.contains(EXPECTED_FINGERPRINT))
        }
    }

    /** Verifies missing packaged content degrades through the contract result instead of throwing. */
    @Test
    fun bundledSqliteProbeDegradesMissingPackagedContent() = withTemporaryDirectory { directory ->
        val missingSource = PackagedBinarySource {
            throw IOException("missing packaged catalog fixture")
        }
        val probe = BundledContentProbe(
            databaseFactory = catalogDatabaseFactory(missingSource, File(directory, "work")),
        )

        val result = probe.run()

        assertEquals(DebugShellProbeStatus.DEGRADED, result.status)
        assertTrue(result.summary.contains("packaged_source_unavailable"))
    }
}
