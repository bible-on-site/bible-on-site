package com.tanah.daily929.dev

import android.app.Instrumentation
import android.os.SystemClock
import android.view.View
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.data.PasukSegment
import com.tanah.daily929.dev.reader.ui.PerekReaderController
import com.tanah.daily929.dev.reader.ui.PerekReaderSurface
import com.tanah.daily929.dev.recitation.ALIGNMENT_READY
import com.tanah.daily929.dev.recitation.RecitationBookPack
import com.tanah.daily929.dev.recitation.RecitationCatalog
import com.tanah.daily929.dev.recitation.RecitationClipWriter
import com.tanah.daily929.dev.recitation.RecitationLibrary
import com.tanah.daily929.dev.recitation.RecitationPackSource
import com.tanah.daily929.dev.recitation.RecitationPackage
import com.tanah.daily929.dev.recitation.RecitationRange
import com.tanah.daily929.dev.recitation.RecitationTrack
import com.tanah.daily929.dev.recitation.RecitationWord
import com.tanah.daily929.dev.recitation.sha256Hex
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import kotlinx.serialization.json.Json

private const val SAMPLE_RATE = 8_000
private const val MS_PER_SECOND = 1_000
private const val POLL_MS = 25L

internal const val PLAYBACK = "playback"
internal const val ID_HEADER_PLAY = "HeaderPlayButton"
internal const val ID_SELECTION_PLAY = "SelectionRecitationButton"

/** How the synthetic recording of the displayed perek is delivered. */
internal data class RecitationFixtureOptions(
    val wordMs: Double = 100.0,
    val installed: Boolean = true,
    val textMatches: Boolean = true,
    val beforePackOpens: () -> Unit = {},
)

/**
 * Checkouts carry no generated recitation catalog or audio, so the shell's own library is pointed at a
 * silent recording aligned to the installed text of the displayed perek. The reader controls, engine,
 * decoder, player and focus stay the product ones.
 */
internal fun Instrumentation.installRecitationFixture(
    surface: PerekReaderSurface,
    options: RecitationFixtureOptions = RecitationFixtureOptions(),
): RecitationLibrary {
    val pasukim = awaitPasukim(surface)
    val wav = File(targetContext.cacheDir, "recitation-parity.wav")
    val track = silentTrack(wav, pasukim, options)
    val audio = wav.readBytes()
    val pack = ByteArrayOutputStream().also { out ->
        ZipOutputStream(out).use { zip ->
            zip.putNextEntry(ZipEntry(track.playbackFileName))
            zip.write(audio)
        }
    }.toByteArray()
    val catalog = RecitationCatalog(
        version = 1,
        content = RecitationPackage(version = 1, tracks = listOf(track)),
        books = listOf(RecitationBookPack(1, sha256Hex(pack), pack.size.toLong(), listOf(track.perekId))),
    )
    val library = surface.recitation.privateField<RecitationLibrary>("library")
    val json = Json.encodeToString(RecitationCatalog.serializer(), catalog)
    library.setPrivateField("catalogText", { json })
    val packs = RecitationPackSource {
        options.beforePackOpens()
        pack.inputStream()
    }
    library.setPrivateField("packs", packs)
    library.privateField<Any>("archiveValidator").setPrivateField("packs", packs)
    library.setPrivateField("verified", false)
    library.removeAll()
    library.refresh()
    if (options.installed) wav.copyTo(library.audioFile(track), overwrite = true).also { reverify(library) }
    runOnMainSync { surface.recitation.refresh() }
    return library
}

private fun reverify(library: RecitationLibrary) {
    library.setPrivateField("verified", false)
    library.refresh()
}

private fun silentTrack(wav: File, pasukim: List<Pasuk>, options: RecitationFixtureOptions): RecitationTrack {
    val words = pasukim.flatMap { pasuk ->
        pasuk.segments.mapIndexedNotNull { index, segment ->
            if (segment.type == PasukSegment.Type.QRI && segment.value.any { it in 'א'..'ת' }) {
                RecitationWord(pasuk.pasukNum, index + 1, segment.value)
            } else {
                null
            }
        }
    }.mapIndexed { index, spoken ->
        val word = if (index == 0 && !options.textMatches) spoken.copy(text = spoken.text + spoken.text) else spoken
        word.copy(startMs = index * options.wordMs, endMs = (index + 1) * options.wordMs)
    }
    val durationMs = words.size * options.wordMs
    val pcm = ByteArray((durationMs * SAMPLE_RATE / MS_PER_SECOND).toInt() * Short.SIZE_BYTES)
    RecitationClipWriter(wav, listOf(RecitationRange(0.0, durationMs)), 0.0, SAMPLE_RATE, channels = 1).use {
        it.write(pcm, pcm.size, firstFrame = 0L)
        it.finish()
    }
    val perekId = pasukim.first().perekId
    val text = words.joinToString("\n") { "${it.pasuk}:${it.segment}:${it.text}" }
    return RecitationTrack(
        perekId = perekId,
        audioUrl = "https://example.org/recordings/${perekId}_record.mp3",
        audioSha256 = sha256Hex(wav.readBytes()),
        textSha256 = sha256Hex(text.toByteArray()),
        durationMs = durationMs,
        alignmentStatus = ALIGNMENT_READY,
        words = words,
    )
}

/** The resumed reader, skipping [previous] while a relaunch is still replacing it. */
internal fun Instrumentation.readerSurface(previous: PerekReaderSurface? = null): PerekReaderSurface {
    val deadline = SystemClock.uptimeMillis() + ADAPTIVE_CONTENT_TIMEOUT_MS
    while (SystemClock.uptimeMillis() < deadline) {
        val surface = awaitReaderSurface(POLL_MS)
        if (surface != null && surface !== previous) return surface
    }
    error("Timed out waiting for the reader surface")
}

internal fun Instrumentation.awaitPasukim(surface: PerekReaderSurface): List<Pasuk> {
    var pasukim: List<Pasuk>? = null
    await("perek text") {
        val state = surface.controller.loads.loadState(surface.displayedPerekId)
        pasukim = (state as? PerekReaderController.LoadState.Loaded)?.payload?.pesukim
        pasukim != null
    }
    return checkNotNull(pasukim)
}

/** Polls [condition] on the main thread. */
internal fun Instrumentation.await(
    what: String,
    timeoutMs: Long = ADAPTIVE_CONTENT_TIMEOUT_MS,
    condition: () -> Boolean,
) {
    val deadline = SystemClock.uptimeMillis() + timeoutMs
    var met = false
    while (!met) {
        runOnMainSync { met = condition() }
        if (!met) {
            check(SystemClock.uptimeMillis() < deadline) { "Timed out waiting for $what" }
            SystemClock.sleep(POLL_MS)
        }
    }
}

internal fun <T> Instrumentation.onMain(read: () -> T): T {
    var value: T? = null
    runOnMainSync { value = read() }
    @Suppress("UNCHECKED_CAST")
    return value as T
}

/** Removes the synthetic recording and restores the audio preference defaults. */
internal fun Instrumentation.resetRecitationState() {
    val surface = awaitReaderSurface(ADAPTIVE_INTERACTION_TIMEOUT_MS)
    runOnMainSync {
        surface?.recitation?.reset()
        surface?.preferences?.run {
            recitationSpeed = 1.0
            recitationVolume = 1.0
            recitationVersePauseMs = -1
        }
    }
    File(targetContext.filesDir, "extensions/recitation").deleteRecursively()
}
