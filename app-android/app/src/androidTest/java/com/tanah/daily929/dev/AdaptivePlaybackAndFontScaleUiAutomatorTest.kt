package com.tanah.daily929.dev

import android.app.Activity
import android.app.Instrumentation
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.widget.TextView
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Until
import com.tanah.daily929.dev.content.AndroidAtomicFileRename
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.data.PasukSegment
import com.tanah.daily929.dev.recitation.ALIGNMENT_READY
import com.tanah.daily929.dev.recitation.AndroidRecitationDecoder
import com.tanah.daily929.dev.recitation.AndroidRecitationPlayer
import com.tanah.daily929.dev.recitation.RecitationClipCache
import com.tanah.daily929.dev.recitation.RecitationEngine
import com.tanah.daily929.dev.recitation.RecitationFocus
import com.tanah.daily929.dev.recitation.RecitationLibrary
import com.tanah.daily929.dev.recitation.RecitationPackSource
import com.tanah.daily929.dev.recitation.RecitationPlatform
import com.tanah.daily929.dev.recitation.RecitationRequest
import com.tanah.daily929.dev.recitation.RecitationScheduler
import com.tanah.daily929.dev.recitation.RecitationSessionSnapshot
import com.tanah.daily929.dev.recitation.RecitationSettings
import com.tanah.daily929.dev.recitation.RecitationState
import com.tanah.daily929.dev.recitation.applyAudio
import com.tanah.daily929.dev.recitation.sha256Hex
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.Executors
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Verifies live `fontScale` recreation with adaptive layout re-evaluation (AR-L4) and
 * on-device MediaPlayer recitation continuity across same-activity recreation, paused
 * restoration, and relaunch without autoplay (AR-S2, AR-S6).
 */
@RunWith(AndroidJUnit4::class)
class AdaptivePlaybackAndFontScaleUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val harness = AdaptiveDeviceHarness(instrumentation)
    private val device = harness.device

    /** Ensures the product-shell lane is active before each test. */
    @Before
    fun setUp() {
        harness.assumeProductShellLane()
    }

    /** Live `fontScale` changes recreate the reader, re-evaluate spread eligibility, and keep selection. */
    @Test
    fun liveFontScaleRecreationReevaluatesSpreadAndPreservesReaderState() {
        val previous = device.executeShellCommand("settings get system font_scale").trim()
        try {
            device.executeShellCommand("settings put system font_scale 1.0")
            harness.launchReader()
            val original = awaitReaderAtScale(1f)
            val originalSize = scriptureTextSize(original)
            val startedWide = harness.waitForResource(ID_COMPANION_PANE, ADAPTIVE_INTERACTION_TIMEOUT_MS)

            checkNotNull(device.findObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_PASUK_TEXT))).longClick()
            assertTrue("selection bar did not open", harness.waitForResource(ID_SELECTION_BAR))

            device.executeShellCommand("settings put system font_scale 1.5")
            val enlarged = awaitReaderAtScale(1.5f, previousActivity = original, selectionActive = true)
            assertNotSame("fontScale change did not recreate the reader activity", original, enlarged)
            assertTrue(
                "scripture text did not grow at 1.5x fontScale",
                scriptureTextSize(enlarged, selectionActive = true) > originalSize,
            )
            assertSelectionPreserved()
            if (device.hasObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_COMPANION_PANE))) {
                val companion = harness.requireBounds(ID_COMPANION_PANE)
                val reader = harness.requireBounds(ID_READER_SURFACE)
                assertTrue("enlarged spread panes overlapped", companion.right <= reader.left)
            }

            device.executeShellCommand("settings put system font_scale 1.0")
            val restored = awaitReaderAtScale(1f, previousActivity = enlarged, selectionActive = true)
            assertNotSame("returning to 1.0x fontScale did not recreate the reader", enlarged, restored)
            assertSelectionPreserved()
            if (startedWide) {
                val companion = harness.requireBounds(ID_COMPANION_PANE, ADAPTIVE_CONTENT_TIMEOUT_MS)
                val reader = harness.requireBounds(ID_READER_SURFACE, ADAPTIVE_CONTENT_TIMEOUT_MS)
                assertTrue("wide RTL spread did not return at 1.0x fontScale", companion.right <= reader.left)
            }
        } finally {
            val command = if (previous.toFloatOrNull() == null) {
                "settings delete system font_scale"
            } else {
                "settings put system font_scale $previous"
            }
            device.executeShellCommand(command)
        }
    }

    /** Real MediaPlayer playback resumes on recreation and never autoplays when paused or relaunched. */
    @Test
    fun recitationPlaybackContinuityOnRecreationAndNoAutoplayOnPausedOrRelaunchRestore() {
        val sandbox = File(
            harness.context.cacheDir,
            "adaptive-recitation-${SystemClock.uptimeMillis()}",
        ).apply { mkdirs() }
        val worker = Executors.newSingleThreadExecutor()
        val engines = mutableListOf<RecitationEngine>()
        try {
            val fixture = buildSyntheticWavRecitationFixture(sandbox)
            val library = fixture.library
            library.refresh()
            library.download(SYNTHETIC_PEREK_ID)

            fun assertRestoresPausedWithoutAutoplay(snapshot: RecitationSessionSnapshot, failureMessage: String) {
                val restored = createDeviceEngine(fixture.library, sandbox, worker).also(engines::add)
                instrumentation.runOnMainSync {
                    assertTrue(snapshot.applyAudio(fixture.library, restored, fixture.pasukim))
                }
                instrumentation.awaitEngineState(restored, RecitationState.PAUSED)
                SystemClock.sleep(NO_AUTOPLAY_OBSERVE_MS)
                assertEquals(failureMessage, RecitationState.PAUSED, instrumentation.readEngineState(restored))
            }

            val first = createDeviceEngine(library, sandbox, worker).also(engines::add)
            instrumentation.runOnMainSync {
                first.play(RecitationRequest(CHAPTER_KEY, SYNTHETIC_PEREK_ID, fixture.pasukim))
            }
            instrumentation.awaitEngineState(first, RecitationState.PLAYING)
            val clockStartSourceMs = instrumentation.awaitPlayerClock(first)
            SystemClock.sleep(PLAYBACK_ADVANCE_MS)

            val playingSnapshot = instrumentation.captureSnapshot(first, fixture.audioSha)
            assertTrue(
                "playback did not advance during the 450 ms player-clock window",
                (playingSnapshot.playback?.sourceMs ?: 0.0) > clockStartSourceMs,
            )
            val sameActivityPlaying = decodeRoundTrip(playingSnapshot.forRecreation(sameActivity = true))
            val resumedPlaying = createDeviceEngine(library, sandbox, worker).also(engines::add)
            instrumentation.runOnMainSync {
                assertTrue(sameActivityPlaying.applyAudio(library, resumedPlaying, fixture.pasukim))
            }
            instrumentation.awaitEngineState(resumedPlaying, RecitationState.PLAYING)
            assertTrue(
                "recreated player did not restore playback offset",
                (instrumentation.readResumePoint(resumedPlaying)?.sourceMs ?: 0.0) >=
                    (playingSnapshot.playback?.sourceMs ?: 0.0) - SEEK_SLOP_MS,
            )

            assertRestoresPausedWithoutAutoplay(
                snapshot = decodeRoundTrip(playingSnapshot.forRecreation(sameActivity = false)),
                failureMessage = "relaunch restore auto-started audio",
            )

            instrumentation.runOnMainSync { resumedPlaying.toggle() }
            instrumentation.awaitEngineState(resumedPlaying, RecitationState.PAUSED)
            val pausedSnapshot = instrumentation.captureSnapshot(resumedPlaying, fixture.audioSha)
            assertRestoresPausedWithoutAutoplay(
                snapshot = decodeRoundTrip(pausedSnapshot.forRecreation(sameActivity = true)),
                failureMessage = "paused recreation auto-started audio",
            )
        } finally {
            instrumentation.runOnMainSync { engines.forEach(RecitationEngine::release) }
            worker.shutdownNow()
            sandbox.deleteRecursively()
        }
    }

    private fun awaitReaderAtScale(
        scale: Float,
        previousActivity: Activity? = null,
        selectionActive: Boolean = false,
    ): Activity {
        val deadline = SystemClock.uptimeMillis() + ADAPTIVE_CONTENT_TIMEOUT_MS
        while (SystemClock.uptimeMillis() < deadline) {
            val activity = instrumentation.resumedActivity()?.takeUnless { it === previousActivity }
            val ready = activity != null &&
                activity.resources.configuration.fontScale == scale &&
                scriptureTextSize(activity, selectionActive) > 0f
            if (ready) {
                return checkNotNull(activity)
            }
            SystemClock.sleep(POLL_MS)
        }
        error("Reader did not load at font scale $scale")
    }

    private fun scriptureTextSize(activity: Activity, selectionActive: Boolean = false): Float {
        if (!selectionActive) {
            val chapter = By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_PEREK_SOURCE).text(ADAPTIVE_TEST_PEREK_SOURCE)
            assertTrue(
                "the same perek did not reopen",
                device.wait(Until.hasObject(chapter), ADAPTIVE_CONTENT_TIMEOUT_MS) == true,
            )
        }
        assertTrue("scripture did not load", harness.waitForResource(ID_PASUK_TEXT, ADAPTIVE_CONTENT_TIMEOUT_MS))
        var size = 0f
        instrumentation.runOnMainSync { size = activity.findViewById<TextView>(R.id.PasukText)?.textSize ?: 0f }
        return size
    }

    private fun assertSelectionPreserved() {
        val expected = By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_SELECTION_COUNT).text(ADAPTIVE_SELECTION_ONE_PASUK)
        assertTrue(
            "logical pasuk selection did not survive fontScale recreation",
            device.wait(Until.hasObject(expected), ADAPTIVE_CONTENT_TIMEOUT_MS) == true,
        )
    }

    private companion object {
        private const val CHAPTER_KEY = "chapter:1"
        private const val PLAYBACK_ADVANCE_MS = 450L
        private const val NO_AUTOPLAY_OBSERVE_MS = 350L
        private const val SEEK_SLOP_MS = 200.0
    }
}

private const val SYNTHETIC_PEREK_ID = 1
private const val POLL_MS = 50L

private fun Instrumentation.captureSnapshot(engine: RecitationEngine, audioSha: String): RecitationSessionSnapshot {
    val point = checkNotNull(readResumePoint(engine)) { "engine did not expose a resume point" }
    return RecitationSessionSnapshot(
        perekId = SYNTHETIC_PEREK_ID,
        chapterSelection = false,
        bookmarkMs = null,
        playback = point,
        recordingSha = audioSha,
    )
}

private fun Instrumentation.readEngineState(engine: RecitationEngine): RecitationState {
    lateinit var state: RecitationState
    runOnMainSync { state = engine.state }
    return state
}

private fun Instrumentation.readResumePoint(engine: RecitationEngine) =
    run {
        var point: com.tanah.daily929.dev.recitation.RecitationResumePoint? = null
        runOnMainSync { point = engine.resumePoint }
        point
    }

private fun Instrumentation.awaitEngineState(engine: RecitationEngine, expected: RecitationState) {
    val deadline = SystemClock.uptimeMillis() + ADAPTIVE_CONTENT_TIMEOUT_MS
    while (SystemClock.uptimeMillis() < deadline) {
        if (readEngineState(engine) == expected) return
        SystemClock.sleep(POLL_MS)
    }
    error("RecitationEngine did not reach $expected (last=${readEngineState(engine)})")
}

/**
 * Waits for the platform player clock to start within the suite's existing interaction budget.
 *
 * `RecitationState.PLAYING` is set when `MediaPlayer.start()` returns. Emulator audio delivery can
 * still be scheduling its first output frames then, so measuring from that synchronous state change
 * would test emulator startup latency rather than recitation continuity. The unchanged 450 ms
 * advancement window starts only after this real player clock has advanced.
 */
private fun Instrumentation.awaitPlayerClock(engine: RecitationEngine): Double {
    val deadline = SystemClock.uptimeMillis() + ADAPTIVE_INTERACTION_TIMEOUT_MS
    var previousSourceMs = readResumePoint(engine)?.sourceMs ?: 0.0
    while (SystemClock.uptimeMillis() < deadline) {
        SystemClock.sleep(POLL_MS)
        val currentSourceMs = readResumePoint(engine)?.sourceMs ?: 0.0
        if (currentSourceMs > previousSourceMs) return currentSourceMs
        previousSourceMs = currentSourceMs
    }
    error("Recitation player clock did not start within the existing interaction budget (last=$previousSourceMs)")
}

private data class SyntheticWavFixture(
    val library: RecitationLibrary,
    val pasukim: List<Pasuk>,
    val audioSha: String,
)

private fun decodeRoundTrip(snapshot: RecitationSessionSnapshot): RecitationSessionSnapshot =
    checkNotNull(RecitationSessionSnapshot.decode(snapshot.encode())).also { assertNotNull(it.playback) }

private fun createDeviceEngine(
    library: RecitationLibrary,
    sandbox: File,
    worker: java.util.concurrent.Executor,
): RecitationEngine {
    val handler = Handler(Looper.getMainLooper())
    val settings = object : RecitationSettings {
        override val recitationSpeed: Double = 1.0
        override val recitationVolume: Double = 0.0
        override val recitationVersePauseMs: Int = -1
    }
    val focus = object : RecitationFocus {
        override fun claim(onLost: () -> Unit): Boolean = true
        override fun abandon() = Unit
    }
    val scheduler = object : RecitationScheduler {
        override fun postDelayed(task: Runnable, delayMs: Long) {
            handler.postDelayed(task, delayMs)
        }

        override fun cancel(task: Runnable) {
            handler.removeCallbacks(task)
        }
    }
    val platform = RecitationPlatform(
        player = AndroidRecitationPlayer(),
        clipper = RecitationClipCache(File(sandbox, "clips"), AndroidRecitationDecoder()),
        focus = focus,
        scheduler = scheduler,
        background = worker,
        main = { handler.post(it) },
    )
    return RecitationEngine(library, settings, platform)
}

private fun buildSyntheticWavRecitationFixture(sandbox: File): SyntheticWavFixture {
    val wavBytes = generateSilentPcmWav(durationSeconds = 3, sampleRate = 8_000)
    val audioSha = sha256Hex(wavBytes)
    val trackFileName = "$audioSha.mp3"
    val pasukim = listOf(
        Pasuk(1, 1, "אב", listOf(PasukSegment(PasukSegment.Type.QRI, "אב", null))),
        Pasuk(1, 2, "גד", listOf(PasukSegment(PasukSegment.Type.QRI, "גד", null))),
    )
    val textSha = sha256Hex("1:1:אב\n2:1:גד".toByteArray())
    val packBytes = ByteArrayOutputStream().also { out ->
        ZipOutputStream(out).use { zip ->
            zip.putNextEntry(ZipEntry(trackFileName))
            zip.write(wavBytes)
        }
    }.toByteArray()
    val packSha = sha256Hex(packBytes)
    val catalog = """{"version":1,"package":{"version":1,"tracks":[{"perekId":1,
        "audioUrl":"https://example.org/recordings/1_record.mp3","audioSha256":"$audioSha",
        "textSha256":"$textSha","durationMs":3000,"alignmentStatus":"$ALIGNMENT_READY",
        "words":[{"pasuk":1,"segment":1,"text":"אב","startMs":100,"endMs":1200},
                 {"pasuk":2,"segment":1,"text":"גד","startMs":1400,"endMs":2600}]}]},
        "books":[{"seferId":1,"sha256":"$packSha","sizeBytes":${packBytes.size},"perekIds":[1]}]}"""
    val library = RecitationLibrary(
        catalogText = { catalog },
        dataDirectory = sandbox,
        packs = RecitationPackSource { ByteArrayInputStream(packBytes) },
        atomicRename = AndroidAtomicFileRename,
    )
    return SyntheticWavFixture(library, pasukim, audioSha)
}

private fun generateSilentPcmWav(durationSeconds: Int, sampleRate: Int): ByteArray {
    val dataSize = durationSeconds * sampleRate * 2
    val buffer = ByteBuffer.allocate(WAV_HEADER_BYTES + dataSize).order(ByteOrder.LITTLE_ENDIAN)
    buffer.put("RIFF".toByteArray(Charsets.US_ASCII))
    buffer.putInt(WAV_RIFF_BASE + dataSize)
    buffer.put("WAVE".toByteArray(Charsets.US_ASCII))
    buffer.put("fmt ".toByteArray(Charsets.US_ASCII))
    buffer.putInt(PCM_CHUNK_SIZE)
    buffer.putShort(PCM_FORMAT_TAG)
    buffer.putShort(MONO_CHANNEL)
    buffer.putInt(sampleRate)
    buffer.putInt(sampleRate * 2)
    buffer.putShort(BLOCK_ALIGN_16BIT_MONO)
    buffer.putShort(BITS_PER_SAMPLE_16)
    buffer.put("data".toByteArray(Charsets.US_ASCII))
    buffer.putInt(dataSize)
    return buffer.array()
}

private const val WAV_HEADER_BYTES = 44
private const val WAV_RIFF_BASE = 36
private const val PCM_CHUNK_SIZE = 16
private const val PCM_FORMAT_TAG: Short = 1
private const val MONO_CHANNEL: Short = 1
private const val BLOCK_ALIGN_16BIT_MONO: Short = 2
private const val BITS_PER_SAMPLE_16: Short = 16
