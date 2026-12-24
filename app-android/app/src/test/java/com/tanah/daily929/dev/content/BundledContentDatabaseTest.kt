package com.tanah.daily929.dev.content

import com.tanah.daily929.dev.diagnostics.DiagnosticLogSink
import com.tanah.daily929.dev.diagnostics.DiagnosticLogger
import java.io.File
import java.io.IOException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Host-unit coverage for validated bundled SQLite access and crash-free degradation. */
class BundledContentDatabaseTest {
    /** Verifies a valid Tanah database opens read-only through the contract surface. */
    @Test
    fun `open validates the tanah schema and exposes bounded queries`() = withTemporaryDirectory { directory ->
        val packageFile = File(directory, PACKAGE_FILE_NAME)
        createSqliteDatabase(packageFile, TANAH_SCHEMA_FILE)

        val result = open(packageFile, directory, BundledContentDatabaseContracts.TANAH_VIEW)

        val ready = result as ContentDatabaseOpenResult.Ready
        assertNull(ready.fingerprint)
        val count = ready.database.use { database ->
            database.query("SELECT COUNT(*) AS count FROM tanah_perek") { row -> row.long("count") }.single()
        }
        assertEquals(0L, count)
    }

    /** Verifies catalog fingerprint adoption and ordered content access. */
    @Test
    fun `open validates catalog metadata and reads typed rows`() = withTemporaryDirectory { directory ->
        val packageFile = File(directory, PACKAGE_FILE_NAME)
        createSqliteDatabase(
            packageFile,
            CATALOG_SCHEMA_FILE,
            listOf(
                "INSERT INTO _metadata (key, value) VALUES ('build_timestamp', '1700000000')",
                "INSERT INTO parshan (id, name, birth_year, has_pic) VALUES (1, 'רשי', NULL, 0)",
                "INSERT INTO perush (id, name, parshan_id, comp_date, pub_date, priority) " +
                    "VALUES (1, 'תרגום', 1, NULL, NULL, 0), (2, 'רש\"י', 1, NULL, NULL, 100)",
            ),
        )

        val result = open(packageFile, directory, BundledContentDatabaseContracts.PERUSHIM_CATALOG)

        val ready = result as ContentDatabaseOpenResult.Ready
        assertEquals("1700000000", ready.fingerprint)
        val rows = ready.database.use { database ->
            database.query("SELECT name, priority FROM perush ORDER BY priority ASC") { row ->
                row.string("name") to row.long("priority")
            }
        }
        assertEquals(listOf("תרגום" to 0L, "רש\"י" to 100L), rows)
    }

    /** Verifies a schema-valid SQLite file with missing client columns is never partially used. */
    @Test
    fun `open rejects schema mismatch as unavailable`() = withTemporaryDirectory { directory ->
        val packageFile = File(directory, PACKAGE_FILE_NAME)
        createSqliteDatabase(
            packageFile,
            TANAH_SCHEMA_FILE,
            listOf("DROP TABLE tanah_perek"),
        )

        val result = open(packageFile, directory, BundledContentDatabaseContracts.TANAH_VIEW)

        val unavailable = result as ContentDatabaseOpenResult.Unavailable
        assertEquals(ContentDatabaseUnavailableReason.SCHEMA_MISMATCH, unavailable.reason)
        assertTrue(unavailable.detail.contains("tanah_perek"))
    }

    /** Verifies malformed content fingerprint metadata degrades the catalog atomically. */
    @Test
    fun `open rejects malformed catalog build timestamp`() = withTemporaryDirectory { directory ->
        val packageFile = File(directory, PACKAGE_FILE_NAME)
        createSqliteDatabase(
            packageFile,
            CATALOG_SCHEMA_FILE,
            listOf("INSERT INTO _metadata (key, value) VALUES ('build_timestamp', 'corrupt')"),
        )

        val result = open(packageFile, directory, BundledContentDatabaseContracts.PERUSHIM_CATALOG)

        val unavailable = result as ContentDatabaseOpenResult.Unavailable
        assertEquals(ContentDatabaseUnavailableReason.CONTENT_FINGERPRINT_MISMATCH, unavailable.reason)
    }

    /** Verifies absent content fingerprint metadata degrades the catalog atomically. */
    @Test
    fun `open rejects a missing catalog build timestamp`() = withTemporaryDirectory { directory ->
        val packageFile = File(directory, PACKAGE_FILE_NAME)
        createSqliteDatabase(packageFile, CATALOG_SCHEMA_FILE)

        val result = open(packageFile, directory, BundledContentDatabaseContracts.PERUSHIM_CATALOG)

        val unavailable = result as ContentDatabaseOpenResult.Unavailable
        assertEquals(ContentDatabaseUnavailableReason.CONTENT_FINGERPRINT_MISMATCH, unavailable.reason)
    }

    /** Verifies a missing package and missing working copy degrade without throwing. */
    @Test
    fun `open degrades missing package and missing copy without throwing`() = withTemporaryDirectory { directory ->
        val workingDirectory = File(directory, "work")
        val database = BundledContentDatabase(
            contract = BundledContentDatabaseContracts.TANAH_VIEW,
            packagedSource = MissingSource,
            databaseFactory = JdbcSqliteDatabase.Factory,
            sourceVersion = SOURCE_VERSION,
            workingDirectory = workingDirectory,
            platformEdges = BundledContentPlatformEdges(atomicRename = JavaAtomicFileRename),
        )

        val result = database.open()

        val unavailable = result as ContentDatabaseOpenResult.Unavailable
        assertEquals(ContentDatabaseUnavailableReason.PACKAGED_SOURCE_UNAVAILABLE, unavailable.reason)
    }

    /** Verifies unavailable content is classified once through the diagnostics seam. */
    @Test
    fun `open reports unavailable content through the diagnostics seam`() = withTemporaryDirectory { directory ->
        val writes = mutableListOf<String>()
        val diagnosticLogger = DiagnosticLogger(
            DiagnosticLogSink { severity, tag, message -> writes += "$severity|$tag|$message" },
        )
        val database = BundledContentDatabase(
            contract = BundledContentDatabaseContracts.TANAH_VIEW,
            packagedSource = MissingSource,
            databaseFactory = JdbcSqliteDatabase.Factory,
            sourceVersion = SOURCE_VERSION,
            workingDirectory = File(directory, "work"),
            platformEdges = BundledContentPlatformEdges(
                atomicRename = JavaAtomicFileRename,
                diagnosticLogger = diagnosticLogger,
            ),
        )

        val result = database.open()

        assertEquals(
            ContentDatabaseUnavailableReason.PACKAGED_SOURCE_UNAVAILABLE,
            (result as ContentDatabaseOpenResult.Unavailable).reason,
        )
        assertEquals(
            listOf(
                "WARNING|TanahNative|content-database.open subject=tanah-view " +
                    "detail=packaged_source_unavailable",
            ),
            writes,
        )
    }

    /** Verifies corrupt or contract-invalid application updates cannot erase usable offline content. */
    @Test
    fun `open retains valid offline content after an invalid packaged update`() {
        withTemporaryDirectory { directory ->
            val packageFile = File(directory, PACKAGE_FILE_NAME)
            createSqliteDatabase(packageFile, TANAH_SCHEMA_FILE)
            val firstResult = open(packageFile, directory, BundledContentDatabaseContracts.TANAH_VIEW)
            (firstResult as ContentDatabaseOpenResult.Ready).database.close()

            packageFile.writeBytes("corrupt".toByteArray(Charsets.UTF_8))
            val secondResult = open(
                packageFile,
                directory,
                BundledContentDatabaseContracts.TANAH_VIEW,
                sourceVersion = UPDATED_SOURCE_VERSION,
            )

            val ready = secondResult as ContentDatabaseOpenResult.Ready
            ready.database.close()
        }

        withTemporaryDirectory { directory ->
            val packageFile = File(directory, PACKAGE_FILE_NAME)
            createSqliteDatabase(packageFile, TANAH_SCHEMA_FILE)
            val firstResult = open(packageFile, directory, BundledContentDatabaseContracts.TANAH_VIEW)
            (firstResult as ContentDatabaseOpenResult.Ready).database.close()

            createSqliteDatabase(
                packageFile,
                TANAH_SCHEMA_FILE,
                listOf("DROP TABLE tanah_perek"),
            )
            val secondResult = open(
                packageFile,
                directory,
                BundledContentDatabaseContracts.TANAH_VIEW,
                sourceVersion = UPDATED_SOURCE_VERSION,
            )

            val ready = secondResult as ContentDatabaseOpenResult.Ready
            ready.database.close()
        }
    }

    /** Verifies corrupt bytes retained offline degrade as unreadable instead of crashing startup. */
    @Test
    fun `open degrades a corrupt offline copy when no package can repair it`() = withTemporaryDirectory { directory ->
        val workingDirectory = File(directory, "work")
        workingDirectory.mkdirs()
        File(workingDirectory, BundledContentDatabaseContracts.TANAH_VIEW_FILE_NAME)
            .writeBytes("not sqlite".toByteArray(Charsets.UTF_8))
        val database = BundledContentDatabase(
            contract = BundledContentDatabaseContracts.TANAH_VIEW,
            packagedSource = MissingSource,
            databaseFactory = JdbcSqliteDatabase.Factory,
            sourceVersion = SOURCE_VERSION,
            workingDirectory = workingDirectory,
            platformEdges = BundledContentPlatformEdges(atomicRename = JavaAtomicFileRename),
        )

        val result = database.open()

        val unavailable = result as ContentDatabaseOpenResult.Unavailable
        assertEquals(ContentDatabaseUnavailableReason.UNREADABLE_DATABASE, unavailable.reason)
    }

    /** Verifies corrupt working bytes are atomically repaired from the current package before opening. */
    @Test
    fun `open repairs a corrupt working copy from packaged bytes`() = withTemporaryDirectory { directory ->
        val workingDirectory = File(directory, "work")
        workingDirectory.mkdirs()
        File(workingDirectory, BundledContentDatabaseContracts.TANAH_VIEW_FILE_NAME)
            .writeBytes("corrupt".toByteArray(Charsets.UTF_8))
        val packageFile = File(directory, PACKAGE_FILE_NAME)
        createSqliteDatabase(packageFile, TANAH_SCHEMA_FILE)

        val result = open(packageFile, directory, BundledContentDatabaseContracts.TANAH_VIEW, workingDirectory)

        val ready = result as ContentDatabaseOpenResult.Ready
        ready.database.close()
    }

    private class FileSource(private val file: File) : PackagedBinarySource {
        override fun open() = file.inputStream()
    }

    private object MissingSource : PackagedBinarySource {
        override fun open() = throw IOException("missing packaged database")
    }

    private companion object {
        private fun open(
            packageFile: File,
            directory: File,
            contract: BundledContentDatabaseContract,
            workingDirectory: File = File(directory, "work"),
            sourceVersion: String = SOURCE_VERSION,
        ): ContentDatabaseOpenResult = BundledContentDatabase(
            contract = contract,
            packagedSource = FileSource(packageFile),
            databaseFactory = JdbcSqliteDatabase.Factory,
            sourceVersion = sourceVersion,
            workingDirectory = workingDirectory,
            platformEdges = BundledContentPlatformEdges(atomicRename = JavaAtomicFileRename),
        ).open()

        private const val PACKAGE_FILE_NAME = "package.sqlite"
        private const val TANAH_SCHEMA_FILE = "tanah_structure.sql"
        private const val CATALOG_SCHEMA_FILE = "perushim_catalog_structure.sql"
        private const val SOURCE_VERSION = "0.1+100000"
        private const val UPDATED_SOURCE_VERSION = "0.1+100001"
    }
}
