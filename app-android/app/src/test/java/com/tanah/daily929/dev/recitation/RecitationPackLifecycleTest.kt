package com.tanah.daily929.dev.recitation

import com.tanah.daily929.dev.content.JavaAtomicFileRename
import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import java.util.concurrent.CancellationException
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Sefer-pack validation, cancellation, update, and orphan lifecycle. */
class RecitationPackLifecycleTest {
    @get:Rule
    val folder = TemporaryFolder()

    private fun library(
        catalog: String? = RecitationFixtures.catalogText(),
        root: File = folder.root,
        packs: RecitationPackSource = RecitationFixtures.packs(),
    ) = RecitationLibrary({ catalog }, root, packs, JavaAtomicFileRename).also { it.refresh() }

    private val installedDirectory get() = File(folder.root, "extensions/recitation")

    private fun installedFileNames(root: File = folder.root): List<String> =
        File(root, "extensions/recitation").list()?.toList().orEmpty()

    /** Rejects a pack with the wrong digest and honours cancellation. */
    @Test
    fun rejectsAPackWithTheWrongDigestAndHonoursCancellation() {
        val corrupt = library(RecitationFixtures.catalogText(packHash = "0".repeat(64)))

        assertThrows(IllegalStateException::class.java) { corrupt.download(1) }
        corrupt.removeAll()
        assertThrows(CancellationException::class.java) { library().download(1) { true } }
        assertEquals(emptyList<String>(), installedFileNames())
    }

    /** AC-3: cancellation inside one sefer keeps every recording whose extraction completed. */
    @Test
    fun cancellationMidSeferKeepsCompletedPerakimPlayable() {
        val firstBytes = "first-complete-recording".toByteArray()
        val secondBytes = "second-cancelled-recording".toByteArray()
        val first = RecitationFixtures.pendingTrack(1, firstBytes)
        val second = RecitationFixtures.pendingTrack(2, secondBytes)
        val packBytes = RecitationFixtures.zip(
            listOf(first.playbackFileName to firstBytes, second.playbackFileName to secondBytes),
        )
        val catalog = RecitationFixtures.catalogText(
            tracks = listOf(first, second),
            books = listOf(RecitationFixtures.book(1, listOf(1, 2), packBytes)),
        )
        val library = library(catalog, packs = RecitationPackSource { ByteArrayInputStream(packBytes) })
        val firstFile = File(installedDirectory, first.playbackFileName)

        assertThrows(CancellationException::class.java) {
            library.download(1) { firstFile.isFile }
        }

        assertTrue(library.isInstalled(1))
        assertFalse(library.isInstalled(2))
        assertArrayEquals(firstBytes, firstFile.readBytes())
        assertEquals(listOf(first.playbackFileName), installedFileNames())
        assertEquals(RecitationInstallState.PARTIAL, library.installState)
    }

    /** AC-4: archive validation rejects missing and unexpected entries before any byte installs. */
    @Test
    fun rejectsPacksWhoseEntriesDoNotMatchTheCatalogExactly() {
        val first = RecitationFixtures.pendingTrack(1, "first".toByteArray())
        val second = RecitationFixtures.pendingTrack(2, "second".toByteArray())
        val entries = listOf(
            first.playbackFileName to "first".toByteArray(),
            second.playbackFileName to "second".toByteArray(),
        )
        val packs = listOf(
            RecitationFixtures.zip(entries.dropLast(1)),
            RecitationFixtures.zip(entries + ("unexpected.mp3" to "unexpected".toByteArray())),
        )

        packs.forEachIndexed { index, packBytes ->
            val catalog = RecitationFixtures.catalogText(
                tracks = listOf(first, second),
                books = listOf(RecitationFixtures.book(1, listOf(1, 2), packBytes)),
            )
            val root = folder.newFolder("inventory-$index")
            val library = library(catalog, root, RecitationPackSource { ByteArrayInputStream(packBytes) })

            assertThrows(IllegalStateException::class.java) { library.download(1) }
            assertEquals(emptyList<String>(), installedFileNames(root))
        }
    }

    /** AC-4: a valid archive carrying tampered track bytes never installs those bytes. */
    @Test
    fun rejectsTamperedTrackBytesWithoutInstallingThem() {
        val track = RecitationFixtures.pendingTrack(1, "catalogued".toByteArray())
        val packBytes = RecitationFixtures.zip(listOf(track.playbackFileName to "tampered".toByteArray()))
        val catalog = RecitationFixtures.catalogText(
            tracks = listOf(track),
            books = listOf(RecitationFixtures.book(1, listOf(1), packBytes)),
        )
        val library = library(catalog, packs = RecitationPackSource { ByteArrayInputStream(packBytes) })

        assertThrows(IOException::class.java) { library.download(1) }

        assertFalse(library.isInstalled(1))
        assertEquals(emptyList<String>(), installedFileNames())
    }

    /** AC-5: a timing-only catalog update observes the unchanged audio as installed. */
    @Test
    fun timingOnlyCatalogUpdateDoesNotDownloadUnchangedAudioAgain() {
        library().download(1)
        val updated = RecitationFixtures.track().copy(
            words = listOf(
                RecitationWord(1, 1, "אב", 150.0, 950.0),
                RecitationWord(2, 1, "גד", 2100.0, 3100.0),
            ),
        )
        val updatedCatalog = RecitationFixtures.catalogText(
            tracks = listOf(updated),
            books = listOf(RecitationFixtures.book(1, listOf(1), RecitationFixtures.packBytes)),
        )
        var packOpens = 0
        val countingPacks = RecitationPackSource {
            packOpens++
            ByteArrayInputStream(RecitationFixtures.packBytes)
        }
        val updatedLibrary = library(updatedCatalog, packs = countingPacks)

        updatedLibrary.download(1)

        assertEquals(0, packOpens)
        assertTrue(updatedLibrary.isInstalled(1))
        assertEquals(RecitationInstallState.INSTALLED, updatedLibrary.installState)
    }

    /** A derived-playback update keeps the old MP3 only until the verified ogg replacement installs. */
    @Test
    fun derivedPlaybackUpdateRetainsArchivalMp3UntilReplacementInstalls() {
        val mp3Bytes = "archival-mp3".toByteArray()
        val oggBytes = "derived-ogg-opus".toByteArray()
        val original = RecitationFixtures.pendingTrack(1, mp3Bytes)
        val originalPack = RecitationFixtures.zip(listOf(original.playbackFileName to mp3Bytes))
        val originalCatalog = RecitationFixtures.catalogText(
            tracks = listOf(original),
            books = listOf(RecitationFixtures.book(1, listOf(1), originalPack)),
        )
        library(originalCatalog, packs = RecitationPackSource { ByteArrayInputStream(originalPack) }).download(1)
        val updated = original.copy(
            playback = RecitationPlayback(
                format = "ogg-opus",
                sha256 = sha256Hex(oggBytes),
                sizeBytes = oggBytes.size.toLong(),
                bitrate = 24_000,
                sourceSha256 = original.audioSha256,
            ),
        )
        val updatedPack = RecitationFixtures.zip(listOf(updated.playbackFileName to oggBytes))
        val updatedCatalog = RecitationFixtures.catalogText(
            tracks = listOf(updated),
            books = listOf(RecitationFixtures.book(1, listOf(1), updatedPack)),
        )
        val updatedLibrary = library(updatedCatalog, packs = RecitationPackSource { ByteArrayInputStream(updatedPack) })

        assertFalse(updatedLibrary.isInstalled(1))
        assertEquals(listOf(original.playbackFileName), installedFileNames())

        updatedLibrary.download(1)

        assertTrue(updatedLibrary.isInstalled(1))
        assertArrayEquals(oggBytes, updatedLibrary.audioFile(updated).readBytes())
        assertEquals(listOf(updated.playbackFileName), installedFileNames())
    }

    /** AC-6: install/remove cycles leave neither payload files nor install fragments behind. */
    @Test
    fun repeatedInstallAndRemoveCyclesLeaveNoPayloadOrphans() {
        val library = library()

        repeat(2) {
            library.download(1)
            assertEquals(listOf(RecitationFixtures.trackFileName), installedFileNames())
            library.removeAll()
            assertEquals(emptyList<String>(), installedFileNames())
        }

        assertFalse(library().isInstalled(1))
        assertEquals(emptyList<String>(), installedFileNames())
    }
}
