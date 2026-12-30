package com.tanah.daily929.dev

import android.app.Instrumentation
import android.os.Handler
import android.os.Looper
import com.tanah.daily929.dev.content.AndroidAtomicFileRename
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.data.PasukSegment
import com.tanah.daily929.dev.reader.ui.PerekReaderSurface
import com.tanah.daily929.dev.reader.ui.RecitationRequests
import com.tanah.daily929.dev.recitation.ALIGNMENT_READY
import com.tanah.daily929.dev.recitation.AndroidRecitationDecoder
import com.tanah.daily929.dev.recitation.AndroidRecitationPlayer
import com.tanah.daily929.dev.recitation.RecitationBookPack
import com.tanah.daily929.dev.recitation.RecitationCatalog
import com.tanah.daily929.dev.recitation.RecitationClipCache
import com.tanah.daily929.dev.recitation.RecitationClipWriter
import com.tanah.daily929.dev.recitation.RecitationEngine
import com.tanah.daily929.dev.recitation.RecitationFailure
import com.tanah.daily929.dev.recitation.RecitationFocus
import com.tanah.daily929.dev.recitation.RecitationLibrary
import com.tanah.daily929.dev.recitation.RecitationPackage
import com.tanah.daily929.dev.recitation.RecitationPlatform
import com.tanah.daily929.dev.recitation.RecitationRange
import com.tanah.daily929.dev.recitation.RecitationScheduler
import com.tanah.daily929.dev.recitation.RecitationState
import com.tanah.daily929.dev.recitation.RecitationTrack
import com.tanah.daily929.dev.recitation.RecitationWord
import com.tanah.daily929.dev.recitation.sha256Hex
import java.io.File
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executor
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue

/** Exercises the reader selection's recitation handler with a local, silent Android playback fixture. */
internal class ReadingModePlayback(
    private val instrumentation: Instrumentation,
    surface: PerekReaderSurface,
    canonical: List<Pasuk>,
) : AutoCloseable {
    private val directory = File(instrumentation.targetContext.cacheDir, "reading-mode-${UUID.randomUUID()}")
        .also { check(it.mkdir()) }
    private val source = File(directory, "source.wav")
    private val draft = readingModeRecording(canonical)
    val track = draft.copy(audioSha256 = writeSilentRecording(source, draft.durationMs))
    private val library = installReadingModeRecording(directory, source, track)
    private val worker = Executors.newSingleThreadExecutor()
    private val handler = Handler(Looper.getMainLooper())
    private val cache = RecitationClipCache(File(directory, "clips"), AndroidRecitationDecoder())
    private var requestedRanges = emptyList<RecitationRange>()
    private val engine = RecitationEngine(
        library,
        surface.preferences,
        RecitationPlatform(
            player = AndroidRecitationPlayer(),
            clipper = { track, source, ranges, pauseMs ->
                requestedRanges = ranges
                cache.clip(track, source, ranges, pauseMs)
            },
            focus = object : RecitationFocus {
                override fun claim(onLost: () -> Unit) = true
                override fun abandon() = Unit
            },
            scheduler = object : RecitationScheduler {
                override fun postDelayed(task: Runnable, delayMs: Long) {
                    handler.postDelayed(task, delayMs)
                }

                override fun cancel(task: Runnable) = handler.removeCallbacks(task)
            },
            background = worker,
            main = Executor { handler.post(it) },
        ),
    )
    private val requests = RecitationRequests(surface, library, engine) { false }

    /** Runs the same handler as the selection bar and captures the range that reaches the clipper. */
    fun playSelection(): List<RecitationRange> {
        val finished = CountDownLatch(1)
        var playingKey: String? = null
        var playbackFailure: RecitationFailure? = null
        instrumentation.runOnMainSync {
            engine.reset()
            engine.listener = object : RecitationEngine.Listener {
                override fun onRecitationChanged() {
                    if (engine.state == RecitationState.PLAYING) {
                        playingKey = engine.cursor.playingKey
                        finished.countDown()
                    }
                }

                override fun onRecitingWord(perekId: Int, word: RecitationWord?) = Unit

                override fun onRecitationFailed(failure: RecitationFailure) {
                    playbackFailure = failure
                    finished.countDown()
                }
            }
            requests.playFromBar()
        }
        assertTrue(
            "selection playback did not start",
            finished.await(ADAPTIVE_CONTENT_TIMEOUT_MS, TimeUnit.MILLISECONDS),
        )
        assertNull("selection playback failed", playbackFailure)
        assertEquals("verses:${track.perekId}:1", playingKey)
        return requestedRanges
    }

    override fun close() {
        instrumentation.runOnMainSync { engine.release() }
        worker.shutdownNow()
        check(worker.awaitTermination(ADAPTIVE_INTERACTION_TIMEOUT_MS, TimeUnit.MILLISECONDS))
        directory.deleteRecursively()
    }
}

private const val WORD_INTERVAL_MS = 100.0
private const val SAMPLE_RATE = 8_000
private const val MS_PER_SECOND = 1_000

/** Aligns the fixture to the chapter's canonical segment coordinates. */
internal fun readingModeRecording(canonical: List<Pasuk>): RecitationTrack {
    val words = canonical.flatMap { pasuk ->
        pasuk.segments.mapIndexedNotNull { index, segment ->
            if (segment.type == PasukSegment.Type.QRI && segment.value.any { it in 'א'..'ת' }) {
                RecitationWord(pasuk.pasukNum, index + 1, segment.value)
            } else {
                null
            }
        }
    }.mapIndexed { index, word ->
        word.copy(startMs = index * WORD_INTERVAL_MS, endMs = (index + 1) * WORD_INTERVAL_MS)
    }
    assertTrue(words.isNotEmpty())
    val text = words.joinToString("\n") { "${it.pasuk}:${it.segment}:${it.text}" }
    val perekId = canonical.first().perekId
    return RecitationTrack(
        perekId = perekId,
        audioUrl = "https://example.org/recordings/${perekId}_record.mp3",
        audioSha256 = "0".repeat(64),
        textSha256 = sha256Hex(text.toByteArray()),
        durationMs = words.size * WORD_INTERVAL_MS,
        alignmentStatus = ALIGNMENT_READY,
        words = words,
    ).also { it.validate() }
}

private fun writeSilentRecording(file: File, durationMs: Double): String {
    val pcm = ByteArray((durationMs * SAMPLE_RATE / MS_PER_SECOND).toInt() * Short.SIZE_BYTES)
    RecitationClipWriter(file, listOf(RecitationRange(0.0, durationMs)), 0.0, SAMPLE_RATE, channels = 1).use {
        it.write(pcm, pcm.size, firstFrame = 0L)
        it.finish()
    }
    return sha256Hex(file.readBytes())
}

private fun installReadingModeRecording(directory: File, source: File, track: RecitationTrack): RecitationLibrary {
    val catalog = RecitationCatalog(
        version = 1,
        content = RecitationPackage(version = 1, tracks = listOf(track)),
        books = listOf(RecitationBookPack(1, track.audioSha256, source.length(), listOf(track.perekId))),
    )
    return RecitationLibrary(
        catalogText = { Json.encodeToString(RecitationCatalog.serializer(), catalog) },
        dataDirectory = directory,
        packs = { null },
        atomicRename = AndroidAtomicFileRename,
    ).also { library ->
            source.copyTo(library.audioFile(track))
            library.refresh()
            check(library.isInstalled(track.perekId))
        }
}
