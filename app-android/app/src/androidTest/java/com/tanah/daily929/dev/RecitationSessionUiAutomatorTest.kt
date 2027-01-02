package com.tanah.daily929.dev

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import com.tanah.daily929.dev.reader.ui.PerekReaderSurface
import com.tanah.daily929.dev.recitation.RecitationState
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

private const val SESSION_WORD_MS = 500.0
private const val ID_HEADER_SPINNER = "HeaderPlaySpinner"
private const val VERSE_PAUSE_LIVE_MS = 750
private const val POSITION_BEFORE_CHANGE_MS = 1500.0
private const val POSITION_TOLERANCE_MS = 250.0
private const val DURATION_TOLERANCE_MS = 120

/** recitation AC-6 to AC-8: in-place download, live preferences and session boundaries. */
@RunWith(AndroidJUnit4::class)
class RecitationSessionUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val harness = AdaptiveDeviceHarness(instrumentation)

    /** Skips the lanes without the product shell. */
    @Before
    fun setUp() {
        harness.assumeProductShellLane()
    }

    /** Removes the synthetic recording. */
    @After
    fun tearDown() {
        instrumentation.resetRecitationState()
    }

    /** AC-6: an uninstalled perek downloads its pack in place with a spinner, then plays. */
    @Test
    fun uninstalledPerekDownloadsInPlaceThenPlays() {
        harness.launchReader()
        val surface = instrumentation.readerSurface()
        val release = CountDownLatch(1)
        val library = instrumentation.installRecitationFixture(
            surface,
            RecitationFixtureOptions(
                installed = false,
                beforePackOpens = { check(release.await(ADAPTIVE_CONTENT_TIMEOUT_MS, TimeUnit.MILLISECONDS)) },
            ),
        )
        assertTrue(!library.isInstalled(ADAPTIVE_TEST_PEREK_ID))

        harness.clickResource(ID_HEADER_PLAY)
        assertTrue("download progress was not shown", harness.waitForResource(ID_HEADER_SPINNER))
        release.countDown()

        instrumentation.await(PLAYBACK) { surface.playingState == RecitationState.PLAYING }
        assertTrue(library.isInstalled(ADAPTIVE_TEST_PEREK_ID))
        assertTrue("spinner remained", harness.waitUntilGone(ID_HEADER_SPINNER))
    }

    /** AC-7: a speed change reaches the sounding player, and audio preferences survive a relaunch. */
    @Test
    fun audioPreferencesApplyLiveAndPersist() {
        harness.launchReader()
        val surface = instrumentation.readerSurface()
        instrumentation.installRecitationFixture(surface, RecitationFixtureOptions(wordMs = SESSION_WORD_MS))
        harness.clickResource(ID_HEADER_PLAY)
        instrumentation.await(PLAYBACK) { surface.playingState == RecitationState.PLAYING }

        instrumentation.runOnMainSync { surface.preferences.recitationSpeed = 1.5 }
        instrumentation.await("live speed") { surface.mediaPlayerSpeed == 1.5f }
        instrumentation.runOnMainSync {
            surface.preferences.recitationVolume = 0.25
            surface.preferences.recitationVersePauseMs = 750
        }

        val relaunched = relaunchReader(surface)
        instrumentation.runOnMainSync {
            assertEquals(1.5, relaunched.preferences.recitationSpeed, 0.0)
            assertEquals(0.25, relaunched.preferences.recitationVolume, 0.0)
            assertEquals(750, relaunched.preferences.recitationVersePauseMs)
        }
    }

    /** AC-7: a verse-pause change re-bakes the sounding audio live and keeps the playback position. */
    @Test
    fun versePauseChangeAppliesLiveWithoutRestartingPlayback() {
        harness.launchReader()
        val surface = instrumentation.readerSurface()
        instrumentation.installRecitationFixture(surface, RecitationFixtureOptions(wordMs = SESSION_WORD_MS))
        val engine = instrumentation.onMain { surface.engine }
        val pasukCount = instrumentation.awaitPasukim(surface).size
        harness.clickResource(ID_HEADER_PLAY)
        instrumentation.await(PLAYBACK) { surface.playingState == RecitationState.PLAYING }
        instrumentation.await("playback advances") {
            (engine.resumePoint?.sourceMs ?: 0.0) >= POSITION_BEFORE_CHANGE_MS
        }

        val durationBefore = surface.mediaPlayerDuration
        val positionBefore = instrumentation.onMain { engine.resumePoint?.sourceMs } ?: 0.0
        instrumentation.runOnMainSync { surface.preferences.recitationVersePauseMs = VERSE_PAUSE_LIVE_MS }

        val expectedDuration = (durationBefore ?: 0) + VERSE_PAUSE_LIVE_MS * (pasukCount - 1)
        instrumentation.await("re-baked duration") {
            val current = surface.mediaPlayerDuration
            current != null && kotlin.math.abs(current - expectedDuration) <= DURATION_TOLERANCE_MS
        }
        instrumentation.await("playing after the re-bake") { engine.state == RecitationState.PLAYING }
        val positionAfter = instrumentation.onMain { engine.resumePoint?.sourceMs } ?: 0.0
        assertTrue(
            "playback restarted at $positionAfter instead of continuing near $positionBefore",
            positionAfter >= positionBefore - POSITION_TOLERANCE_MS,
        )
    }

    /** AC-8: selecting keeps playback; switching perek or leaving the reader stops it. */
    @Test
    fun selectionKeepsPlaybackWhilePerekSwitchAndLeavingStopIt() {
        harness.launchReader()
        val surface = instrumentation.readerSurface()
        instrumentation.installRecitationFixture(surface, RecitationFixtureOptions(wordMs = SESSION_WORD_MS))
        val engine = instrumentation.onMain { surface.engine }

        harness.clickResource(ID_HEADER_PLAY)
        instrumentation.await(PLAYBACK) { engine.state == RecitationState.PLAYING }
        harness.device.findObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_PASUK_TEXT)).longClick()
        assertTrue(harness.waitForResource(ID_SELECTION_COUNT))
        assertEquals(RecitationState.PLAYING, instrumentation.onMain { engine.state })

        val next = relaunchReader(surface)
        instrumentation.installRecitationFixture(next, RecitationFixtureOptions(wordMs = SESSION_WORD_MS))
        val nextEngine = instrumentation.onMain { next.engine }
        harness.clickResource(ID_HEADER_PLAY)
        instrumentation.await(PLAYBACK) { nextEngine.state == RecitationState.PLAYING }
        harness.clickResource("NextPerekButton")
        instrumentation.await("stop on perek switch") { nextEngine.state == RecitationState.IDLE }

        harness.clickResource("PrevPerekButton")
        instrumentation.await("the first perek") { next.displayedPerekId == ADAPTIVE_TEST_PEREK_ID }
        harness.clickResource(ID_HEADER_PLAY)
        instrumentation.await(PLAYBACK) { nextEngine.state == RecitationState.PLAYING }
        harness.device.pressBack()
        instrumentation.await("stop on leaving") { nextEngine.state == RecitationState.IDLE }
    }

    private fun relaunchReader(previous: PerekReaderSurface): PerekReaderSurface {
        harness.launchReader()
        return instrumentation.readerSurface(previous)
    }
}
