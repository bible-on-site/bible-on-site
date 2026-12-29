package com.tanah.daily929.dev.recitation

import com.tanah.daily929.dev.content.JavaAtomicFileRename
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.data.PasukSegment
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.util.concurrent.Executor
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

/** Multi-perek playback sequencing owned by the recitation engine. */
class RecitationEngineQueueTest : RecitationEngineHarness() {
    private val queuePlayer = ErrorTriggeringPlayer(player)

    private companion object {
        const val QUEUE_KEY = "parasha:1"
    }

    /** Completion of one segment starts the next perek under the same continuous playback key. */
    @Test
    fun `a finished segment chains the next queued perek before releasing focus`() {
        installTwoPerekCatalog()
        val key = QUEUE_KEY

        engine.playQueue(key, continuous = true, requests = queuedRequests(key))
        lane.drain()
        player.onReady()

        assertEquals(RecitationState.PLAYING, engine.state)
        assertEquals(RecitationFixtures.trackFileName, player.opened?.name)

        player.onEnd()
        lane.drain()

        assertEquals(key, engine.cursor.playingKey)
        assertEquals(RecitationState.LOADING, engine.state)
        assertEquals(TwoPerekRecitationFixtures.secondTrackFileName, player.opened?.name)

        player.onReady()
        assertEquals(RecitationState.PLAYING, engine.state)
        player.onEnd()

        assertEquals(RecitationState.IDLE, engine.state)
        assertNull(engine.cursor.playingKey)
        lane.delayed.last().run()
        assertEquals(1, focus.abandoned)
    }

    /** The following segment's clip is warmed while the current segment plays, avoiding the decode gap. */
    @Test
    fun `the next queued clip is prepared while the current segment plays`() {
        installTwoPerekCatalog()
        val key = QUEUE_KEY
        val bounds = listOf(RecitationRange(100.0, 900.0))
        engine.playQueue(
            key,
            continuous = true,
            requests = listOf(
                RecitationRequest(key, 1, RecitationFixtures.pasukim),
                RecitationRequest(key, 2, TwoPerekRecitationFixtures.secondPasukim, ranges = bounds),
            ),
        )
        lane.drain()
        player.onReady()

        assertEquals(emptyList<Pair<List<RecitationRange>, Double>>(), clips)
        lane.drain()

        assertEquals(listOf(bounds to 0.0), clips)

        player.onEnd()
        lane.drain()

        assertEquals(listOf(bounds to 0.0), clips)
    }

    /** Repeating the active queue key toggles pause instead of restarting the unit. */
    @Test
    fun `starting the active queue key toggles pause`() {
        installTwoPerekCatalog()
        val key = QUEUE_KEY
        engine.playQueue(key, continuous = true, requests = queuedRequests(key))
        lane.drain()
        player.onReady()

        engine.playQueue(key, continuous = true, requests = queuedRequests(key))
        lane.drain()

        assertEquals(RecitationState.PAUSED, engine.state)
        assertEquals(RecitationFixtures.trackFileName, player.opened?.name)
    }

    /** Leaving the reader drops pending segments, so a stale completion cannot start them. */
    @Test
    fun `reset drops the queued segments`() {
        installTwoPerekCatalog()
        val key = QUEUE_KEY
        engine.playQueue(key, continuous = true, requests = queuedRequests(key))
        lane.drain()
        player.onReady()
        val staleEnd = player.onEnd

        engine.reset()
        staleEnd()
        lane.drain()

        assertEquals(RecitationFixtures.trackFileName, player.opened?.name)
        assertEquals(RecitationState.IDLE, engine.state)
        assertNull(engine.cursor.playingKey)
    }

    /** Playback failure drops pending segments instead of chaining stale audio after the error. */
    @Test
    fun `failure drops the queued segments`() {
        installTwoPerekCatalog()
        val key = QUEUE_KEY
        engine.playQueue(key, continuous = true, requests = queuedRequests(key))
        lane.drain()
        player.onReady()

        queuePlayer.onError()
        lane.drain()

        assertEquals(RecitationState.IDLE, engine.state)
        assertNull(engine.cursor.playingKey)
        assertEquals(RecitationFixtures.trackFileName, player.opened?.name)
    }

    /** A queue without any installed playable segment leaves the engine idle. */
    @Test
    fun `missing audio does not start an empty queue`() {
        installTwoPerekCatalog(download = false)

        engine.playQueue(QUEUE_KEY, continuous = true, requests = queuedRequests(QUEUE_KEY))
        lane.drain()

        assertNull(player.opened)
        assertEquals(RecitationState.IDLE, engine.state)
    }

    private fun queuedRequests(key: String) = listOf(
        RecitationRequest(key, 1, RecitationFixtures.pasukim),
        RecitationRequest(key, 2, TwoPerekRecitationFixtures.secondPasukim),
    )

    private fun installTwoPerekCatalog(download: Boolean = true) {
        library = RecitationLibrary(
            { TwoPerekRecitationFixtures.catalogText() },
            folder.root,
            TwoPerekRecitationFixtures.packs(),
            JavaAtomicFileRename,
        )
        library.refresh()
        val clipper = RecitationClipper { _, source, ranges, pauseMs ->
            clips += ranges to pauseMs
            java.io.File(source.path + ".wav").apply { writeBytes(byteArrayOf(1)) }
        }
        engine = RecitationEngine(library, settings, RecitationPlatform(queuePlayer, clipper, focus, lane, lane, lane))
        engine.listener = listener
        if (download) {
            library.download(1)
        }
    }
}

/** The cancellable edge of clip prefetching across a reset. */
class RecitationQueuePrefetcherTest {
    /** A stale in-flight clip drains before the replacement warm request instead of starving it. */
    @Test
    fun `a reset queue replacement is warmed after stale clipping drains`() {
        val background = QueuedExecutor()
        val main = QueuedExecutor()
        var clips = 0
        val clipper = RecitationClipper { _, source, _, _ ->
            clips++
            java.io.File(source.path + ".$clips.clip")
        }
        val library = RecitationLibrary(
            { RecitationFixtures.catalogText() },
            java.io.File("unused"),
            RecitationFixtures.packs(),
            JavaAtomicFileRename,
        )
        library.refresh()
        val prefetcher = RecitationQueuePrefetcher(
            library,
            FakeSettings(),
            RecitationPlatform(FakePlayer(), clipper, FakeFocus(), FakeLane(), background, main),
        )
        val bounds = listOf(RecitationRange(100.0, 900.0))
        val stale = RecitationRequest("unit:a", 1, RecitationFixtures.pasukim, bounds)
        val replacement = RecitationRequest("unit:b", 1, RecitationFixtures.pasukim, bounds)

        prefetcher.warm(stale)
        assertEquals(1, background.size)
        prefetcher.clear()
        prefetcher.warm(replacement)
        assertEquals(1, background.size)

        background.runOne()
        main.runOne()
        assertEquals(1, clips)
        assertEquals(1, background.size)

        background.runOne()
        main.runOne()
        assertEquals(2, clips)
        assertNotNull(prefetcher.take(replacement))
    }
}

/** A manually stepped executor for cross-lane prefetch races. */
private class QueuedExecutor : Executor {
    private val tasks = ArrayDeque<Runnable>()
    val size: Int get() = tasks.size

    override fun execute(command: Runnable) {
        tasks.addLast(command)
    }

    fun runOne() {
        tasks.removeFirst().run()
    }
}

/** Captures the terminal error callback without widening the shared fake player's API. */
private class ErrorTriggeringPlayer(
    private val delegate: FakePlayer,
) : RecitationPlayer by delegate {
    var onError: () -> Unit = {}
        private set

    override fun open(file: java.io.File, onReady: () -> Unit, onEnd: () -> Unit, onError: () -> Unit) {
        this.onError = onError
        delegate.open(file, onReady, onEnd, onError)
    }
}

/** The second-perek extension bytes needed only by this queue harness. */
private object TwoPerekRecitationFixtures {
    private val firstAudioHash = sha256Hex(RecitationFixtures.audio)
    private val firstTextHash = sha256Hex("1:1:אב\n2:1:גד".toByteArray())
    private val secondAudio = "second-recorded-bytes".toByteArray()
    private val secondAudioHash = sha256Hex(secondAudio)
    private val secondTextHash = sha256Hex("1:1:הו\n2:1:זי".toByteArray())
    val secondTrackFileName = "$secondAudioHash.mp3"
    val secondPasukim = listOf(
        Pasuk(2, 1, "הו", listOf(PasukSegment(PasukSegment.Type.QRI, "הו", null))),
        Pasuk(2, 2, "זי", listOf(PasukSegment(PasukSegment.Type.QRI, "זי", null))),
    )
    private val packBytes: ByteArray = ByteArrayOutputStream().also { bytes ->
        ZipOutputStream(bytes).use { zip ->
            zip.putNextEntry(ZipEntry(RecitationFixtures.trackFileName))
            zip.write(RecitationFixtures.audio)
            zip.putNextEntry(ZipEntry(secondTrackFileName))
            zip.write(secondAudio)
        }
    }.toByteArray()

    fun catalogText(): String {
        val packHash = sha256Hex(packBytes)
        return """{"version":1,"package":{"version":1,"tracks":[
            {"perekId":1,"audioUrl":"https://example.org/recordings/1_record.mp3","audioSha256":"$firstAudioHash",
            "textSha256":"$firstTextHash","durationMs":4000,"alignmentStatus":"ready","words":[
            {"pasuk":1,"segment":1,"text":"אב","startMs":100,"endMs":900},
            {"pasuk":2,"segment":1,"text":"גד","startMs":2000,"endMs":3000}]},
            {"perekId":2,"audioUrl":"https://example.org/recordings/2_record.mp3","audioSha256":"$secondAudioHash",
            "textSha256":"$secondTextHash","durationMs":4000,"alignmentStatus":"ready","words":[
            {"pasuk":1,"segment":1,"text":"הו","startMs":100,"endMs":900},
            {"pasuk":2,"segment":1,"text":"זי","startMs":2000,"endMs":3000}]}]},
            "books":[{"seferId":1,"sha256":"$packHash","sizeBytes":${packBytes.size},"perekIds":[1,2]}]}"""
    }

    fun packs() = RecitationPackSource { ByteArrayInputStream(packBytes) }
}
