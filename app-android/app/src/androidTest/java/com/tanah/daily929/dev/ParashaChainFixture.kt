package com.tanah.daily929.dev

import android.app.Instrumentation
import android.content.Context
import com.tanah.daily929.dev.parasha.MinhagPreferences
import com.tanah.daily929.dev.parasha.ParashaUnit
import com.tanah.daily929.dev.recitation.ALIGNMENT_READY
import com.tanah.daily929.dev.recitation.AndroidRecitationEnvironment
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
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.data.PasukSegment
import com.tanah.daily929.dev.shell.ProductShellActivity
import com.tanah.daily929.dev.shell.ProductShellController
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import kotlinx.serialization.json.Json

private const val CHAIN_SAMPLE_RATE = 8_000
private const val CHAIN_MS_PER_SECOND = 1_000

/** Silent synthetic recordings of every perek in one division-unit chain. */
internal class ParashaChainSynthesis(
    val catalogJson: String,
    val packBytes: ByteArray,
    val tracks: List<RecitationTrack>,
    val wavs: List<File>,
)

/**
 * Builds one aligned silent recording per chain perek, mirroring the
 * single-perek parity fixture: checkout lanes carry no recitation assets, so
 * the catalog and audio are synthesized while the library, planner, engine,
 * decoder, player and focus stay the product ones.
 */
internal fun synthesizeParashaChain(
    context: Context,
    pasukimByPerek: List<Pair<Int, List<Pasuk>>>,
    wordMs: Double,
): ParashaChainSynthesis {
    val tracks = mutableListOf<RecitationTrack>()
    val wavs = mutableListOf<File>()
    for ((perekId, pasukim) in pasukimByPerek) {
        val wav = File(context.cacheDir, "parasha-chain-$perekId.wav")
        tracks += chainTrack(wav, perekId, pasukim, wordMs)
        wavs += wav
    }
    val pack = ByteArrayOutputStream().also { out ->
        ZipOutputStream(out).use { zip ->
            for ((index, track) in tracks.withIndex()) {
                zip.putNextEntry(ZipEntry(track.playbackFileName))
                zip.write(wavs[index].readBytes())
            }
        }
    }.toByteArray()
    val catalog = RecitationCatalog(
        version = 1,
        content = RecitationPackage(version = 1, tracks = tracks),
        books = listOf(RecitationBookPack(1, sha256Hex(pack), pack.size.toLong(), tracks.map { it.perekId })),
    )
    return ParashaChainSynthesis(
        catalogJson = Json.encodeToString(RecitationCatalog.serializer(), catalog),
        packBytes = pack,
        tracks = tracks,
        wavs = wavs,
    )
}

private fun chainTrack(wav: File, perekId: Int, pasukim: List<Pasuk>, wordMs: Double): RecitationTrack {
    val words = pasukim.flatMap { pasuk ->
        pasuk.segments.mapIndexedNotNull { index, segment ->
            if (segment.type == PasukSegment.Type.QRI && segment.value.any { it in 'א'..'ת' }) {
                RecitationWord(pasuk.pasukNum, index + 1, segment.value)
            } else {
                null
            }
        }
    }.mapIndexed { index, spoken ->
        spoken.copy(startMs = index * wordMs, endMs = (index + 1) * wordMs)
    }
    val durationMs = words.size * wordMs
    val pcm = ByteArray((durationMs * CHAIN_SAMPLE_RATE / CHAIN_MS_PER_SECOND).toInt() * Short.SIZE_BYTES)
    RecitationClipWriter(wav, listOf(RecitationRange(0.0, durationMs)), 0.0, CHAIN_SAMPLE_RATE, channels = 1).use {
        it.write(pcm, pcm.size, firstFrame = 0L)
        it.finish()
    }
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

/** The running product shell's shared recitation environment, reached through its composition root. */
internal fun Instrumentation.shellRecitationEnvironment(): AndroidRecitationEnvironment? {
    val controller = (resumedActivity() as? ProductShellActivity)?.let { activity ->
        val field = ProductShellActivity::class.java.getDeclaredField("controller").also { it.isAccessible = true }
        field.get(activity) as? ProductShellController
    }
    var environment: AndroidRecitationEnvironment? = null
    controller?.let { runOnMainSync { environment = it.state.recitationEnvironment } }
    return environment
}

/**
 * Points the product [library] at the synthetic chain catalog and pack, then
 * installs every recording and reverifies so `track`/`isInstalled` report the
 * chain exactly like a downloaded production pack.
 */
internal fun installParashaChain(library: RecitationLibrary, synthesis: ParashaChainSynthesis) {
    library.setPrivateField("catalogText", { synthesis.catalogJson })
    library.setPrivateField(
        "packs",
        RecitationPackSource { synthesis.packBytes.inputStream() },
    )
    library.setPrivateField("verified", false)
    library.removeAll()
    library.refresh()
    for ((index, track) in synthesis.tracks.withIndex()) {
        synthesis.wavs[index].copyTo(library.audioFile(track), overwrite = true)
    }
    library.setPrivateField("verified", false)
    library.refresh()
}

/** Removes the synthetic chain recordings and restores the audio preference defaults. */
internal fun Instrumentation.resetParashaChainState() {
    shellRecitationEnvironment()?.library?.removeAll()
    File(targetContext.cacheDir, "recitation").deleteRecursively()
}

/** Canonical ordered perek chain of [unit] under the Sefaradi-independent ashkenazi visibility. */
internal fun ashkenaziChainPerakim(unit: ParashaUnit): List<Int> =
    com.tanah.daily929.dev.parasha.ParashaRecitation.playbackSlices(unit, MinhagPreferences.HAFTARA_ASHKENAZI)
        .map { it.perekId }
        .distinctConsecutive()

/** Collapses runs of repeated values, preserving order. */
internal fun <T> List<T>.distinctConsecutive(): List<T> =
    fold(mutableListOf()) { acc, value ->
        if (acc.lastOrNull() != value) acc += value
        acc
    }
