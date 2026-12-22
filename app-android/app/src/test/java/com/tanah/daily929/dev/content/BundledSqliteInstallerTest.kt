package com.tanah.daily929.dev.content

import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Contract coverage for atomic packaged-SQLite adoption and `.srcver` fingerprints. */
class BundledSqliteInstallerTest {
    /** Verifies initial copy bytes and the MAUI-compatible source-version marker shape. */
    @Test
    fun `refresh copies packaged bytes atomically and writes a matching source marker`() {
        withTemporaryDirectory { directory ->
            val source = BytesSource(byteArrayOf(1, 2, 3, 4))
            val copy = installer(directory).refresh(FILE_NAME, source, SOURCE_VERSION)

            assertArrayEquals(source.bytes, copy.readBytes())
            assertTrue(SourceVersionMarker.matches(marker(copy), copy, SOURCE_VERSION))
            assertEquals(
                SourceVersionMarker.UNIX_EPOCH_DOTNET_TICKS,
                SourceVersionMarker.dotnetUtcTicks(0),
            )
        }
    }

    /** Verifies the exact version/size/mtime fingerprint skips reopening packaged bytes. */
    @Test
    fun `refresh trusts only an exact source marker on a later launch`() = withTemporaryDirectory { directory ->
        val source = BytesSource(byteArrayOf(5, 6, 7))
        val installer = installer(directory)
        installer.refresh(FILE_NAME, source, SOURCE_VERSION)
        installer.refresh(FILE_NAME, source, SOURCE_VERSION)

        assertEquals(1, source.opens)
    }

    /** Verifies malformed fingerprint metadata falls back to hash verification without copying identical bytes. */
    @Test
    fun `refresh hash verifies an exact copy when the marker is malformed`() = withTemporaryDirectory { directory ->
        val source = BytesSource(byteArrayOf(8, 9, 10))
        val installer = installer(directory)
        val copy = installer.refresh(FILE_NAME, source, SOURCE_VERSION)
        val fixedModifiedTime = 1_700_000_000_000L
        assertTrue(copy.setLastModified(fixedModifiedTime))
        marker(copy).writeText("not-a-source-stamp", Charsets.UTF_8)

        installer.refresh(FILE_NAME, source, SOURCE_VERSION)

        assertEquals(2, source.opens)
        assertEquals(fixedModifiedTime, copy.lastModified())
        assertTrue(SourceVersionMarker.matches(marker(copy), copy, SOURCE_VERSION))
    }

    /** Verifies changed packaged bytes replace a stale working copy rather than partially merging it. */
    @Test
    fun `refresh replaces a stale copy with the current packaged database`() = withTemporaryDirectory { directory ->
        val installer = installer(directory)
        installer.refresh(FILE_NAME, BytesSource(byteArrayOf(1)), SOURCE_VERSION)

        val copy = installer.refresh(FILE_NAME, BytesSource(byteArrayOf(2, 3)), UPDATED_SOURCE_VERSION)

        assertArrayEquals(byteArrayOf(2, 3), copy.readBytes())
    }

    /** Verifies an app update restamps identical verified bytes and then uses the fast path. */
    @Test
    fun `refresh restamps an identical copy after an app update`() = withTemporaryDirectory { directory ->
        val source = BytesSource(byteArrayOf(13, 14))
        val installer = installer(directory)
        installer.refresh(FILE_NAME, source, SOURCE_VERSION)
        val copy = installer.refresh(FILE_NAME, source, UPDATED_SOURCE_VERSION)
        installer.refresh(FILE_NAME, source, UPDATED_SOURCE_VERSION)

        assertEquals(2, source.opens)
        assertTrue(SourceVersionMarker.matches(marker(copy), copy, UPDATED_SOURCE_VERSION))
    }

    /** Verifies marker publication failure never sacrifices the verified database copy. */
    @Test
    fun `refresh completes when marker publication fails`() = withTemporaryDirectory { directory ->
        val blockedMarker = File(directory, FILE_NAME + SourceVersionMarker.SUFFIX)
        assertTrue(blockedMarker.mkdirs())
        val diagnostics = mutableListOf<String>()

        val copy = installer(directory, diagnostics::add)
            .refresh(FILE_NAME, BytesSource(byteArrayOf(15, 16)), SOURCE_VERSION)

        assertArrayEquals(byteArrayOf(15, 16), copy.readBytes())
        assertTrue(blockedMarker.isDirectory)
        assertTrue(diagnostics.any { diagnostic -> diagnostic.contains("marker write failed") })
    }

    /** Verifies hosts without an app identity always hash-verify and never write ownership markers. */
    @Test
    fun `refresh without a source version hash verifies without a marker`() {
        withTemporaryDirectory { directory ->
            val source = BytesSource(byteArrayOf(17, 18))
            val installer = installer(directory)
            val copy = installer.refresh(FILE_NAME, source, null)
            installer.refresh(FILE_NAME, source, null)

            assertEquals(2, source.opens)
            assertFalse(marker(copy).exists())
        }
    }

    /** Verifies a missing package never deletes the retained offline working copy. */
    @Test
    fun `refresh retains an offline copy when the package is absent`() = withTemporaryDirectory { directory ->
        val existing = File(directory, FILE_NAME)
        existing.writeBytes(byteArrayOf(11, 12))

        val copy = installer(directory).refresh(FILE_NAME, MissingSource, SOURCE_VERSION)

        assertArrayEquals(byteArrayOf(11, 12), copy.readBytes())
        assertFalse(marker(copy).exists())
    }

    private fun installer(directory: File, diagnostic: (String) -> Unit = {}) =
        BundledSqliteInstaller(directory, JavaAtomicFileRename, diagnostic = diagnostic)

    private fun marker(copy: File) = File(copy.path + SourceVersionMarker.SUFFIX)

    private class BytesSource(val bytes: ByteArray) : PackagedBinarySource {
        var opens = 0

        override fun open(): ByteArrayInputStream {
            opens += 1
            return ByteArrayInputStream(bytes)
        }
    }

    private object MissingSource : PackagedBinarySource {
        override fun open() = throw IOException("missing packaged database")
    }

    private companion object {
        private const val FILE_NAME = "content.sqlite"
        private const val SOURCE_VERSION = "1.2+34"
        private const val UPDATED_SOURCE_VERSION = "1.3+35"
    }
}
