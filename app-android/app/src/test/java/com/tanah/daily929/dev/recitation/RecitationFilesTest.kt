package com.tanah.daily929.dev.recitation

import java.io.File
import java.util.concurrent.CancellationException
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Installed audio and derived clips on a real file system. */
class RecitationFilesTest {
    @get:Rule
    val folder = TemporaryFolder()

    private fun library(catalog: String? = RecitationFixtures.catalogText()) =
        RecitationLibrary({ catalog }, folder.root, RecitationFixtures.packs()).also { it.refresh() }

    private val installedDirectory get() = File(folder.root, "extensions/recitation")

    /** A build without catalog offers nothing. */
    @Test
    fun aBuildWithoutCatalogOffersNothing() {
        assertFalse(library(catalog = null).available)
    }

    /** Installs verifies and removes a pack. */
    @Test
    fun installsVerifiesAndRemovesAPack() {
        val library = library()
        library.download(1)

        assertEquals(RecitationInstallState.INSTALLED, library.installState)
        assertArrayEquals(RecitationFixtures.audio, library.audioFile(library.track(1)!!).readBytes())
        assertTrue(library().isInstalled(1))
        library.removeAll()
        assertEquals(RecitationInstallState.NOT_INSTALLED, library.installState)
    }

    /** Sweeps damaged and uncatalogued files. */
    @Test
    fun sweepsDamagedAndUncataloguedFiles() {
        installedDirectory.mkdirs()
        File(installedDirectory, RecitationFixtures.trackFileName).writeText("damaged")
        File(installedDirectory, "orphan.download").writeText("partial")

        assertFalse(library().isInstalled(1))
        assertEquals(0, installedDirectory.list()!!.size)
    }

    /** Rejects a pack with the wrong digest and honours cancellation. */
    @Test
    fun rejectsAPackWithTheWrongDigestAndHonoursCancellation() {
        val corrupt = library(RecitationFixtures.catalogText(packHash = "0".repeat(64)))

        assertThrows(IllegalStateException::class.java) { corrupt.download(1) }
        corrupt.removeAll()
        assertThrows(CancellationException::class.java) { library().download(1) { true } }
        assertEquals(0, installedDirectory.list()!!.size)
    }

    /** Clip writer joins the ranges with silence. */
    @Test
    fun clipWriterJoinsTheRangesWithSilence() {
        val target = folder.newFile("clip.wav")
        // 1000 Hz mono: one frame per millisecond.
        val pcm = ByteArray(20) { (it + 1).toByte() }
        RecitationClipWriter(
            target,
            listOf(RecitationRange(1.0, 3.0), RecitationRange(5.0, 6.0)),
            pauseMs = 2.0,
            sampleRate = 1000,
            channels = 1,
        ).use { writer ->
            writer.write(pcm, pcm.size, 0)
            assertTrue(writer.complete)
            writer.finish()
        }

        val data = target.readBytes().drop(44)
        assertEquals(listOf<Byte>(3, 4, 5, 6, 0, 0, 0, 0, 11, 12), data)
    }

    /** Clip cache reuses identical clips and keys the pause. */
    @Test
    fun clipCacheReusesIdenticalClipsAndKeysThePause() {
        var decodes = 0
        val cache = RecitationClipCache(folder.newFolder("cache")) { _, _, _, target ->
            decodes++
            target.writeText("clip")
        }
        val track = RecitationFixtures.track()
        val source = folder.newFile("source.mp3")

        val first = cache.clip(track, source, track.pasukRanges(), 0.0)
        assertEquals(first, cache.clip(track, source, track.pasukRanges(), 0.0))
        cache.clip(track, source, track.pasukRanges(), 100.0)
        assertEquals(2, decodes)
    }
}
