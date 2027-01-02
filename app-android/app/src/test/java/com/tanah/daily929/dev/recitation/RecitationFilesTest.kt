package com.tanah.daily929.dev.recitation

import com.tanah.daily929.dev.content.JavaAtomicFileRename
import java.io.ByteArrayInputStream
import java.io.File
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Installed audio and derived clips on a real file system. */
class RecitationFilesTest {
    @get:Rule
    val folder = TemporaryFolder()

    private fun library(
        catalog: String? = RecitationFixtures.catalogText(),
        root: File = folder.root,
        packs: RecitationPackSource = RecitationFixtures.packs(),
    ) = RecitationLibrary({ catalog }, root, packs, JavaAtomicFileRename).also { it.refresh() }

    private val installedDirectory get() = File(folder.root, "extensions/recitation")

    /** Builds a two-sefer catalog and library with independent pack bytes. */
    private fun twoBookLibrary(): Pair<RecitationLibrary, List<String>> {
        val firstAudio = "first-sefer".toByteArray()
        val secondAudio = "second-sefer".toByteArray()
        val first = RecitationFixtures.pendingTrack(1, firstAudio)
        val second = RecitationFixtures.pendingTrack(2, secondAudio)
        val firstZip = RecitationFixtures.zip(listOf(first.playbackFileName to firstAudio))
        val secondZip = RecitationFixtures.zip(listOf(second.playbackFileName to secondAudio))
        val catalog = RecitationFixtures.catalogText(
            tracks = listOf(first, second),
            books = listOf(
                RecitationFixtures.book(1, listOf(1), firstZip),
                RecitationFixtures.book(2, listOf(2), secondZip),
            ),
        )
        val packBytes = mapOf(
            "recitation_1.zip" to firstZip,
            "recitation_2.zip" to secondZip,
        )
        val library = library(
            catalog,
            packs = RecitationPackSource { fileName -> packBytes[fileName]?.let(::ByteArrayInputStream) },
        )
        return library to listOf(first.playbackFileName, second.playbackFileName)
    }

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

    /** Downloads and removes one sefer without touching another sefer. */
    @Test
    fun downloadsAndRemovesOneSeferWithoutTouchingAnother() {
        val (library, files) = twoBookLibrary()
        val first = library.books.first { it.seferId == 1 }
        val second = library.books.first { it.seferId == 2 }

        assertEquals(2, library.books.size)
        assertEquals(RecitationInstallState.NOT_INSTALLED, library.bookInstallState(first))
        val progress = mutableListOf<Pair<Int, Int>>()
        library.downloadBook(1, progress = { done, total -> progress += done to total })

        assertEquals(listOf(0 to 1, 1 to 1), progress)

        assertEquals(RecitationInstallState.PARTIAL, library.installState)
        assertEquals(RecitationInstallState.INSTALLED, library.bookInstallState(first))
        assertEquals(RecitationInstallState.NOT_INSTALLED, library.bookInstallState(second))
        assertTrue(File(installedDirectory, files[0]).isFile)
        assertFalse(File(installedDirectory, files[1]).isFile)

        library.downloadBook(2)
        assertEquals(RecitationInstallState.INSTALLED, library.installState)
        library.removeBook(1)

        assertEquals(RecitationInstallState.PARTIAL, library.installState)
        assertFalse(File(installedDirectory, files[0]).exists())
        assertTrue(File(installedDirectory, files[1]).isFile)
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
