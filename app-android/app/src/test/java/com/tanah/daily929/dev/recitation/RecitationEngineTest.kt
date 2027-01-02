package com.tanah.daily929.dev.recitation

import com.tanah.daily929.dev.content.JavaAtomicFileRename
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

private const val CHAPTER = "chapter:1"

/** An engine wired to fake platform edges. */
open class RecitationEngineHarness {
    @get:Rule
    val folder = TemporaryFolder()

    internal val player = FakePlayer()
    internal val focus = FakeFocus()
    internal val lane = FakeLane()
    internal val settings = FakeSettings()
    internal val listener = RecordingListener()
    internal val clips = mutableListOf<Pair<List<RecitationRange>, Double>>()
    protected lateinit var library: RecitationLibrary
    protected lateinit var engine: RecitationEngine

    /** Set up. */
    @Before
    fun setUp() {
        library = RecitationLibrary(
            { RecitationFixtures.catalogText() },
            folder.root,
            RecitationFixtures.packs(),
            JavaAtomicFileRename,
        )
        library.refresh()
        val clipper = RecitationClipper { _, source, ranges, pauseMs ->
            clips += ranges to pauseMs
            File(source.path + ".wav")
        }
        engine = RecitationEngine(library, settings, RecitationPlatform(player, clipper, focus, lane, lane, lane))
        engine.listener = listener
    }

    protected fun chapter(download: Boolean = true) {
        engine.play(RecitationRequest(CHAPTER, 1, RecitationFixtures.pasukim), downloadIfMissing = download)
        lane.drain()
    }

    protected fun started() {
        chapter()
        player.onReady()
    }
}

/** The playback state machine against fake platform edges. */
class RecitationEngineTest : RecitationEngineHarness() {
    /** A tap without download does nothing when not installed. */
    @Test
    fun aTapWithoutDownloadDoesNothingWhenNotInstalled() {
        chapter(download = false)

        assertNull(player.opened)
        assertEquals(RecitationState.IDLE, engine.state)
    }

    /** Downloads then plays highlights and toggles. */
    @Test
    fun downloadsThenPlaysHighlightsAndToggles() {
        started()

        assertTrue(library.isInstalled(1))
        assertEquals(RecitationState.PLAYING, engine.state)
        player.positionMs = 150.0
        lane.delayed.last().run()
        assertEquals("אב", listener.word?.text)
        chapter()
        assertEquals(RecitationState.PAUSED, engine.state)
        engine.toggle()
        assertTrue(player.playing)
    }

    /** A custom pause plays pasuk clips with a wall clock silence. */
    @Test
    fun aCustomPausePlaysPasukClipsWithAWallClockSilence() {
        settings.recitationVersePauseMs = 1000
        settings.recitationSpeed = 2.0
        started()

        assertEquals(RecitationFixtures.track().pasukRanges() to 2000.0, clips.single())
        assertEquals(2f, player.rate)
    }

    /** Resetting an idle engine is a no-op rather than a fabricated playback change. */
    @Test
    fun resettingAnIdleEngineDoesNotPublishAChange() {
        assertFalse(engine.reset())
        assertEquals(0, listener.changes)
    }

    /** Resetting audible playback still publishes the real state transition once. */
    @Test
    fun resettingPlaybackPublishesTheRealStateTransitionOnce() {
        started()
        val before = listener.changes

        assertTrue(engine.reset())
        assertEquals(before + 1, listener.changes)
    }

    /** Reset cancels a pending download so nothing starts. */
    @Test
    fun resetCancelsAPendingDownloadSoNothingStarts() {
        engine.play(RecitationRequest(CHAPTER, 1, RecitationFixtures.pasukim), downloadIfMissing = true)
        val before = listener.changes

        assertTrue(engine.reset())
        lane.drain()

        assertEquals(before + 1, listener.changes)
        assertNull(player.opened)
        assertNull(engine.downloadingPerekId)
        assertTrue(listener.failures.isEmpty())
    }

    /** Dismissing focus drops the download its play button started. */
    @Test
    fun dismissingFocusDropsItsPasukDownload() {
        engine.play(RecitationRequest("pasuk:1:1", 1, RecitationFixtures.pasukim), downloadIfMissing = true)
        engine.cancelFocusDownload()
        lane.drain()

        assertNull(player.opened)
        assertNull(engine.downloadingPerekId)
    }

    /** Dismissing focus keeps a download the bar joined. */
    @Test
    fun dismissingFocusKeepsADownloadTheBarJoined() {
        engine.play(RecitationRequest("pasuk:1:1", 1, RecitationFixtures.pasukim), downloadIfMissing = true)
        engine.play(RecitationRequest(CHAPTER, 1, RecitationFixtures.pasukim), downloadIfMissing = true)
        engine.cancelFocusDownload()
        lane.drain()

        assertTrue(player.opened != null)
    }

    /** Changed text fails without playing. */
    @Test
    fun changedTextFailsWithoutPlaying() {
        engine.play(RecitationRequest(CHAPTER, 1, emptyList()), downloadIfMissing = true)
        lane.drain()

        assertEquals(listOf(RecitationFailure.AUDIO), listener.failures)
        assertNull(player.opened)
    }
}

/** Live preference application to the sounding playback. */
class RecitationEngineLiveSettingsTest : RecitationEngineHarness() {
    /** A verse-pause change re-clips the active chapter and resumes it. */
    @Test
    fun aVersePauseChangeReclipsAndResumes() {
        started()
        player.positionMs = 150.0
        val opensBefore = player.opens

        settings.recitationVersePauseMs = 1000
        engine.applySettings()
        lane.drain()

        assertEquals(opensBefore + 1, player.opens)
        assertEquals(RecitationFixtures.track().pasukRanges() to 1000.0, clips.single())
        player.onReady()
        assertEquals(RecitationState.PLAYING, engine.state)
        assertTrue(player.seeked != null)
    }

    /** Unchanged settings never reload the sounding file. */
    @Test
    fun unchangedSettingsKeepTheSoundingFile() {
        started()
        val opensBefore = player.opens

        engine.applySettings()
        lane.drain()

        assertEquals(opensBefore, player.opens)
        assertTrue(clips.isEmpty())
    }

    /** A speed change with the recording's own pauses never reloads. */
    @Test
    fun aSpeedChangeWithoutCustomPauseKeepsTheSoundingFile() {
        started()
        val opensBefore = player.opens

        settings.recitationSpeed = 2.0
        engine.applySettings()
        lane.drain()

        assertEquals(opensBefore, player.opens)
        assertEquals(2f, player.rate)
    }

    /** A speed change rescales a custom pause's wall-clock silence. */
    @Test
    fun aSpeedChangeRescalesACustomPause() {
        settings.recitationVersePauseMs = 1000
        started()
        assertEquals(1000.0, clips.single().second, 0.0)

        settings.recitationSpeed = 2.0
        engine.applySettings()
        lane.drain()

        assertEquals(2000.0, clips.last().second, 0.0)
    }

    /** A paused playback reloads paused when the pause preference changes. */
    @Test
    fun aPausedPlaybackReloadsPaused() {
        started()
        engine.toggle()
        assertEquals(RecitationState.PAUSED, engine.state)

        settings.recitationVersePauseMs = 1000
        engine.applySettings()
        lane.drain()
        player.onReady()

        assertEquals(RecitationState.PAUSED, engine.state)
        assertFalse(player.playing)
    }

    /** Nothing reloads when playback is idle. */
    @Test
    fun idlePlaybackIgnoresAPauseChange() {
        settings.recitationVersePauseMs = 1000
        engine.applySettings()
        lane.drain()

        assertNull(player.opened)
    }
}

/** Audio focus, completion and superseded work. */
class RecitationEngineFocusTest : RecitationEngineHarness() {
    /** Refused focus reports a device failure. */
    @Test
    fun refusedFocusReportsADeviceFailure() {
        focus.granted = false
        chapter()

        assertEquals(listOf(RecitationFailure.DEVICE), listener.failures)
        assertEquals(RecitationState.IDLE, engine.state)
    }

    /** Lost focus pauses and is requested again on resume. */
    @Test
    fun lostFocusPausesAndIsRequestedAgainOnResume() {
        started()
        focus.lose()

        assertEquals(RecitationState.PAUSED, engine.state)
        focus.granted = false
        engine.toggle()
        assertFalse(player.playing)
    }

    /** The end releases focus after the linger. */
    @Test
    fun theEndReleasesFocusAfterTheLinger() {
        started()
        player.onEnd()

        assertEquals(RecitationState.IDLE, engine.state)
        assertNull(engine.cursor.playingKey)
        lane.delayed.last().run()
        assertEquals(1, focus.abandoned)
    }

    /** A superseded callback is ignored. */
    @Test
    fun aSupersededCallbackIsIgnored() {
        started()
        val staleEnd = player.onEnd
        engine.play(RecitationRequest("verses:1:1", 1, RecitationFixtures.pasukim, listOf(range())))
        lane.drain()
        staleEnd()

        assertEquals("verses:1:1", engine.cursor.playingKey)
    }

    private fun range() = RecitationFixtures.track().pasukRanges().first()
}
