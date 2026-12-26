package com.tanah.daily929.dev.reader.perushim

import com.tanah.daily929.dev.content.ContentDatabaseOpenResult
import com.tanah.daily929.dev.content.JavaAtomicFileRename
import com.tanah.daily929.dev.content.JdbcSqliteDatabase
import com.tanah.daily929.dev.content.PackagedBinarySource
import com.tanah.daily929.dev.content.createSqliteDatabase
import com.tanah.daily929.dev.content.withTemporaryDirectory
import java.io.ByteArrayInputStream
import java.io.FilterInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.sql.DriverManager
import java.util.zip.GZIPOutputStream
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Host-JDBC lifecycle, validation, materialization, removal, and query coverage of the notes service. */
class PerushimNotesServiceTest {

    /** Explicit offline download materializes a gzip payload, validates attribution, and serves queries. */
    @Test
    fun `explicit download materializes validates and serves notes`() = withTemporaryDirectory { directory ->
        val fixture = PerushimNotesFixture(directory)
        val service = fixture.service()
        try {
            assertEquals(PerushimNotesAvailability.MISSING, service.refreshAvailability())
            assertTrue(service.downloadNotes())
            assertEquals(PerushimNotesAvailability.AVAILABLE, service.refreshAvailability())
            val chapter = service.loadChapter(42)
            assertNotNull(chapter)
            assertEquals(listOf(20, 100), chapter?.perushIds)
            assertEquals(listOf("ראשון", "שני"), chapter?.notesFor(1, 100))
            assertEquals(30, service.getPerushMetricsForPerek(42)[100]?.wordCount)
            assertEquals(
                listOf(ReadingProgressUnit("1:0", 10, 10), ReadingProgressUnit("1:1", 20, 30)),
                service.getNoteProgressUnitsForPerek(42, listOf(100))[100],
            )
        } finally {
            service.close()
        }
    }

    /** Removal writes the tombstone first in effect and initialization never resurrects the payload. */
    @Test
    fun `removal tombstone prevents silent resurrection until explicit install`() =
        withTemporaryDirectory { directory ->
        val fixture = PerushimNotesFixture(directory)
        val service = fixture.service()
        try {
            assertTrue(service.downloadNotes())
            service.removeNotes()
            assertEquals(PerushimNotesAvailability.REMOVED_BY_USER, service.refreshAvailability())
            assertFalse(fixture.notesFile().exists())
            assertTrue(fixture.removedMarker().exists())
            assertNull(service.loadChapter(42))
            assertTrue(service.downloadNotes())
            assertFalse(fixture.removedMarker().exists())
            assertEquals(PerushimNotesAvailability.AVAILABLE, service.refreshAvailability())
        } finally {
            service.close()
        }
    }

    /** A catalog-mismatched payload is rejected as unavailable and deleted rather than partially used. */
    @Test
    fun `catalog mismatch rejects and deletes the payload generation`() = withTemporaryDirectory { directory ->
        val fixture = PerushimNotesFixture(directory, snapshotName = "שם אחר")
        val service = fixture.service()
        try {
            assertFalse(service.downloadNotes())
            assertEquals(PerushimNotesAvailability.MISSING, service.refreshAvailability())
            assertFalse(fixture.notesFile().exists())
            assertTrue(fixture.rejectedMarker().exists())
        } finally {
            service.close()
        }
    }

    /** Availability re-probes file disappearance and appearance across reader appearances. */
    @Test
    fun `availability re-probes external disappearance and appearance`() = withTemporaryDirectory { directory ->
        val fixture = PerushimNotesFixture(directory)
        val service = fixture.service()
        try {
            assertTrue(service.downloadNotes())
            service.close()
            assertTrue(fixture.notesFile().delete())
            assertEquals(PerushimNotesAvailability.MISSING, service.refreshAvailability())
            fixture.copyValidNotesDatabase(fixture.notesFile())
            assertEquals(PerushimNotesAvailability.AVAILABLE, service.refreshAvailability())
        } finally {
            service.close()
        }
    }

    /** A cancelled staged copy exposes neither a partial database nor a staged leftover. */
    @Test
    fun `cancelled materialization exposes no partial payload`() = withTemporaryDirectory { directory ->
        val fixture = PerushimNotesFixture(directory)
        lateinit var service: PerushimNotesService
        var cancellationInjected = false
        val cancellingSource = PackagedBinarySource {
            object : FilterInputStream(ByteArrayInputStream(fixture.payloadBytes())) {
                override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
                    if (!cancellationInjected) {
                        cancellationInjected = true
                        service.cancelDownload()
                    }
                    return super.read(buffer, offset, length)
                }
            }
        }
        service = fixture.service(cancellingSource)
        try {
            assertFalse(service.downloadNotes())
            assertTrue(cancellationInjected)
            assertFalse(fixture.notesFile().exists())
            assertFalse(File(fixture.notesFile().path + PerushimPayloadInstaller.STAGED_SUFFIX).exists())
            assertEquals(PerushimNotesAvailability.MISSING, service.refreshAvailability())
        } finally {
            service.close()
        }
    }

    /** Fixture assembling catalog bytes, valid notes bytes, and the gzip packaged source. */
    private class PerushimNotesFixture(
        private val directory: File,
        private val snapshotName: String = "אונקלוס",
    ) {
        private val catalogFile = File(directory, "catalog.sqlite")
        private val validNotesFile = File(directory, "valid-notes.sqlite")
        private val payloadBytes: ByteArray

        init {
            createCatalog()
            createValidNotes()
            payloadBytes = gzip(validNotesFile.readBytes())
        }

        /** Creates the notes service against app-like files in the temporary directory. */
        fun service(packagedSource: PackagedBinarySource? = null): PerushimNotesService = PerushimNotesService(
            dataDirectory = directory,
            packagedPayloadSource = packagedSource ?: PackagedBinarySource { ByteArrayInputStream(payloadBytes) },
            databaseFactory = JdbcSqliteDatabase.Factory,
            catalogService = catalogService(),
            atomicRename = JavaAtomicFileRename,
        )

        /** Compressed payload bytes for delivery-edge simulations. */
        fun payloadBytes(): ByteArray = payloadBytes

        /** Local notes database path. */
        fun notesFile(): File = File(directory, PerushimNotesService.NOTES_DB_NAME)

        /** Deliberate-removal marker path. */
        fun removedMarker(): File = File(directory, PerushimNotesService.REMOVED_MARKER_NAME)

        /** Rejected-generation marker path. */
        fun rejectedMarker(): File = File(directory, PerushimNotesService.REJECTED_MARKER_NAME)

        /** Copies the fixture's valid notes bytes to [destination]. */
        fun copyValidNotesDatabase(destination: File) {
            validNotesFile.copyTo(destination, overwrite = true)
        }

        private fun catalogService(): PerushimCatalogService = PerushimCatalogService {
            ContentDatabaseOpenResult.Ready(
                JdbcSqliteDatabase.Factory.openReadOnly(catalogFile),
                BUILD_TIMESTAMP.toString(),
            )
        }

        private fun createCatalog() {
            createSqliteDatabase(catalogFile, "perushim_catalog_structure.sql")
            executeStatements(
                catalogFile,
                "INSERT INTO _metadata(key,value) VALUES('build_timestamp','$BUILD_TIMESTAMP')",
                "INSERT INTO parshan(id,name) VALUES(1,'פלוני')",
                "INSERT INTO perush(id,name,parshan_id,priority) VALUES(20,'אונקלוס',1,1)",
                "INSERT INTO perush(id,name,parshan_id,priority) VALUES(100,'רש\"י',1,2)",
            )
        }

        private fun createValidNotes() {
            createSqliteDatabase(validNotesFile, "perushim_notes_structure.sql")
            executeStatements(
                validNotesFile,
                "INSERT INTO _metadata(key,value) VALUES('schema_version','2')",
                "INSERT INTO _metadata(key,value) VALUES('build_timestamp','$BUILD_TIMESTAMP')",
                """INSERT INTO _metadata(key,value) VALUES('perush_catalog','{"20":"$snapshotName","100":"רש\"י"}')""",
                "INSERT INTO perek_perush(perek_id,perush_id) VALUES(42,20)",
                "INSERT INTO perek_perush(perek_id,perush_id) VALUES(42,100)",
                "INSERT INTO tanah_perush_metric(perush_id,perek_id,word_count,estimated_seconds," +
                    "words_per_minute,calc_version,source_hash) VALUES(100,42,30,10,180,1,'hash')",
                "INSERT INTO tanah_note_metric(perush_id,perek_id,pasuk,note_idx,word_count," +
                    "cumulative_words,calc_version,source_hash) VALUES(100,42,1,0,10,10,1,'hash')",
                "INSERT INTO tanah_note_metric(perush_id,perek_id,pasuk,note_idx,word_count," +
                    "cumulative_words,calc_version,source_hash) VALUES(100,42,1,1,20,30,1,'hash')",
            )
            insertBlob(validNotesFile)
        }

        private fun insertBlob(databaseFile: File) {
            val blob = PerushNoteBlobCodec.encode(
                listOf(
                    PerushNoteRecord(20, 1, 0, "אונקלוס"),
                    PerushNoteRecord(100, 1, 1, "שני"),
                    PerushNoteRecord(100, 1, 0, "ראשון"),
                ),
            )
            DriverManager.getConnection("jdbc:sqlite:${databaseFile.absolutePath}").use { connection ->
                connection.prepareStatement("INSERT INTO note_blob(perek_id,data) VALUES(?,?)").use { statement ->
                    statement.setInt(1, 42)
                    statement.setBytes(2, blob)
                    statement.executeUpdate()
                }
            }
        }

        private companion object {
            private const val BUILD_TIMESTAMP = 1794703304L
        }
    }
}

/** Executes [statements] against [databaseFile] in one host-JDBC connection. */
private fun executeStatements(databaseFile: File, vararg statements: String) {
    DriverManager.getConnection("jdbc:sqlite:${databaseFile.absolutePath}").use { connection ->
        connection.createStatement().use { statement ->
            for (sql in statements) {
                statement.execute(sql)
            }
        }
    }
}

/** Gzip-compresses [bytes] exactly like the offline packaged payload. */
private fun gzip(bytes: ByteArray): ByteArray {
    val output = ByteArrayOutputStream()
    GZIPOutputStream(output).use { it.write(bytes) }
    return output.toByteArray()
}
