package com.tanah.daily929.dev

import android.app.Instrumentation
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.SystemClock
import android.text.Spanned
import android.text.style.BackgroundColorSpan
import android.view.ViewGroup
import android.widget.TextView
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import com.tanah.daily929.dev.reader.ui.PerekPageContentView
import com.tanah.daily929.dev.reader.ui.PerekReaderSurface
import com.tanah.daily929.dev.recitation.RecitationLibrary
import com.tanah.daily929.dev.recitation.RecitationState
import java.util.concurrent.CopyOnWriteArrayList
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

private const val MISMATCH_HINT = "ההקלטה אינה תואמת לטקסט המותקן"
private const val ID_FOCUSED_PASUK_OVERLAY = "FocusedPasukOverlay"
private const val FOCUSED_OPEN_ERROR = "focused view did not open"
private const val FOLLOWED_WORDS = 12
private const val PREVIEW_WORD_MS = 500.0
private const val SCROLL_SWIPE_STEPS = 24
private const val SCROLL_SETTLE_TIMEOUT_MS = 3_000L
private const val SCROLL_SETTLE_POLL_MS = 100L

/** recitation AC-1 to AC-5 through the product reader controls. */
@RunWith(AndroidJUnit4::class)
class RecitationParityUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val harness = AdaptiveDeviceHarness(instrumentation)
    private val device = harness.device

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

    /** AC-1: browsing leaves other audio alone; playback interrupts it and then hands it back. */
    @Test
    fun otherAudioIsInterruptedOnlyWhilePlaying() {
        val manager = instrumentation.targetContext.getSystemService(AudioManager::class.java)
        val changes = CopyOnWriteArrayList<Int>()
        val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
            .setOnAudioFocusChangeListener { changes += it }
            .build()
        harness.launchReader()
        val opened = instrumentation.readerSurface()
        assertEquals(AudioManager.AUDIOFOCUS_REQUEST_GRANTED, manager.requestAudioFocus(request))
        try {
            harness.launchReader()
            harness.clickResource("NextPerekButton")
            harness.clickResource("PrevPerekButton")
            val surface = instrumentation.readerSurface(opened)
            instrumentation.await("the first perek") { surface.displayedPerekId == ADAPTIVE_TEST_PEREK_ID }
            instrumentation.installRecitationFixture(surface)
            assertEquals("browsing interrupted other audio", emptyList<Int>(), changes.toList())

            harness.resource(ID_PASUK_TEXT).click()
            instrumentation.await(PLAYBACK) { surface.playingState == RecitationState.PLAYING }
            instrumentation.await("focus loss") { changes.contains(AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) }

            instrumentation.await("the pasuk to end") { surface.playingState == RecitationState.IDLE }
            instrumentation.await("focus return") { changes.lastOrNull() == AudioManager.AUDIOFOCUS_GAIN }
        } finally {
            manager.abandonAudioFocusRequest(request)
        }
    }

    /** AC-2: a recording of another text edition is explained and never plays. */
    @Test
    fun mismatchedRecordingIsExplainedAndNeverPlays() {
        harness.launchReader()
        val surface = instrumentation.readerSurface()
        instrumentation.installRecitationFixture(surface, RecitationFixtureOptions(textMatches = false))

        assertFalse("header play stayed enabled", harness.resource(ID_HEADER_PLAY).isEnabled)
        harness.resource("PasukText").click()
        device.waitForIdle()
        assertEquals(RecitationState.IDLE, instrumentation.onMain { surface.playingState })

        harness.resource("PasukText").longClick()
        assertTrue(harness.waitForResource(ID_SELECTION_BAR))
        val button = harness.resource(ID_SELECTION_PLAY)
        assertFalse("selection play stayed enabled", button.isEnabled)
        assertEquals(MISMATCH_HINT, button.contentDescription)
    }

    /** AC-3: a tap plays one pasuk and a double tap opens the focused view without restarting it. */
    @Test
    fun tapPlaysOnePasukAndDoubleTapKeepsItPlaying() {
        harness.launchReader()
        val surface = instrumentation.readerSurface()
        instrumentation.installRecitationFixture(surface, RecitationFixtureOptions(wordMs = PREVIEW_WORD_MS))
        val pasuk = device.findObjects(By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_PASUK_TEXT))[1]
        val center = pasuk.visibleCenter

        device.click(center.x, center.y)
        instrumentation.await("pasuk preview") {
            surface.playingState == RecitationState.PLAYING && surface.recitation.recitingWord != null
        }
        val key = instrumentation.onMain { surface.engine.cursor.playingKey }
        assertTrue("not a single pasuk request: $key", key?.startsWith("pasuk:$ADAPTIVE_TEST_PEREK_ID:") == true)
        val before = instrumentation.onMain { surface.engine.resumePoint?.sourceMs ?: 0.0 }

        instrumentation.doubleTapAt(center.x, center.y)
        assertTrue(FOCUSED_OPEN_ERROR, harness.waitForResource(ID_FOCUSED_PASUK_OVERLAY))
        assertEquals(key, instrumentation.onMain { surface.engine.cursor.playingKey })
        assertEquals(RecitationState.PLAYING, instrumentation.onMain { surface.playingState })
        assertTrue("audio restarted", instrumentation.onMain { surface.engine.resumePoint!!.sourceMs } > before)
    }

    /** perek-reader AC-7: Back closes the focused view while playback and the reader viewport stay intact. */
    @Test
    fun backFromFocusedPasukRestoresScrollAndKeepsPlayback() {
        harness.launchReader()
        val surface = instrumentation.readerSurface()
        val library = instrumentation.installRecitationFixture(
            surface,
            RecitationFixtureOptions(wordMs = PREVIEW_WORD_MS),
        )
        instrumentation.await("scrollable scripture rows") {
            val page = surface.carousel.currentPage() as? PerekPageContentView
            page?.scrollView?.canScrollVertically(1) == true
        }
        device.swipe(
            device.displayWidth / 2,
            device.displayHeight * 3 / 4,
            device.displayWidth / 2,
            device.displayHeight / 4,
            SCROLL_SWIPE_STEPS,
        )
        instrumentation.await("scripture scrolling") { surface.pageScrollY > 0 }
        val settleDeadline = SystemClock.uptimeMillis() + SCROLL_SETTLE_TIMEOUT_MS
        var previousScrollY = -1
        var scrollBefore = instrumentation.onMain { surface.pageScrollY }
        while (scrollBefore != previousScrollY) {
            assertTrue("scripture scrolling did not settle", SystemClock.uptimeMillis() < settleDeadline)
            SystemClock.sleep(SCROLL_SETTLE_POLL_MS)
            previousScrollY = scrollBefore
            scrollBefore = instrumentation.onMain { surface.pageScrollY }
        }
        val center = longestVisiblePasukCenter(instrumentation, device, surface, library)

        device.click(center.first, center.second)
        instrumentation.await("pasuk preview before focusing") {
            surface.playingState == RecitationState.PLAYING && surface.recitation.recitingWord != null
        }
        val key = instrumentation.onMain { surface.engine.cursor.playingKey }
        instrumentation.doubleTapAt(center.first, center.second)
        assertTrue(FOCUSED_OPEN_ERROR, harness.waitForResource(ID_FOCUSED_PASUK_OVERLAY))

        device.pressBack()
        assertTrue(
            "focused view did not close on Back",
            harness.waitUntilGone(ID_FOCUSED_PASUK_OVERLAY, ADAPTIVE_INTERACTION_TIMEOUT_MS),
        )
        assertTrue("the reader did not return", harness.waitForResource(ID_PASUK_TEXT))
        assertEquals(key, instrumentation.onMain { surface.engine.cursor.playingKey })
        assertEquals(RecitationState.PLAYING, instrumentation.onMain { surface.playingState })
        instrumentation.await("the exact reader viewport to restore") {
            surface.pageScrollY == scrollBefore
        }
    }

    /** AC-4: chapter playback highlights the sounding word and scrolls it into view. */
    @Test
    fun chapterPlaybackHighlightsAndFollowsTheSpokenPasuk() {
        harness.launchReader()
        val surface = instrumentation.readerSurface()
        instrumentation.installRecitationFixture(surface)
        instrumentation.runOnMainSync { surface.preferences.recitationSpeed = 2.0 }
        val top = instrumentation.onMain { surface.pageScrollY }

        harness.clickResource(ID_HEADER_PLAY)
        val spoken = mutableSetOf<Pair<Int, Int>>()
        instrumentation.await("auto-scroll") {
            surface.recitation.recitingWord?.let { spoken += it.pasuk to it.segment }
            surface.pageScrollY > top
        }
        assertTrue("words were not highlighted in turn", spoken.size > FOLLOWED_WORDS)
        instrumentation.await("the spoken pasuk on screen") {
            surface.recitation.recitingWord?.let { surface.isPasukOnScreen(it.pasuk) } == true
        }
    }

    /** AC-4: playback-driven highlighting still selects the sounding canonical word under letter spacing. */
    @Test
    fun playbackHighlightKeepsTheSpokenCanonicalWordUnderLetterSpacing() {
        harness.launchReader()
        val surface = instrumentation.readerSurface()
        instrumentation.installRecitationFixture(surface, RecitationFixtureOptions(wordMs = 1_000.0))
        val preferences = surface.preferences
        val previousSpacing = preferences.readingLetterSpacing
        try {
            instrumentation.runOnMainSync { preferences.readingLetterSpacing = 2.0 }
            instrumentation.await("letter-spaced scripture rows") {
                (surface.pasukRow(1)?.letterSpacing ?: 0f) > 0.05f
            }

            harness.clickResource(ID_HEADER_PLAY)
            instrumentation.await("playback word highlight") {
                val word = surface.recitation.recitingWord ?: return@await false
                val row = surface.pasukRow(word.pasuk) ?: return@await false
                val text = row.text as? Spanned ?: return@await false
                val highlight = text.getSpans(0, text.length, BackgroundColorSpan::class.java).singleOrNull()
                    ?: return@await false
                text.substring(text.getSpanStart(highlight), text.getSpanEnd(highlight)) == word.text
            }
            instrumentation.runOnMainSync {
                val word = checkNotNull(surface.recitation.recitingWord)
                val row = checkNotNull(surface.pasukRow(word.pasuk))
                val text = row.text as Spanned
                val highlight = text.getSpans(0, text.length, BackgroundColorSpan::class.java).single()
                assertTrue("letter spacing was not applied", row.letterSpacing > 0.05f)
                assertEquals(word.text, text.substring(text.getSpanStart(highlight), text.getSpanEnd(highlight)))
            }
        } finally {
            instrumentation.runOnMainSync { preferences.readingLetterSpacing = previousSpacing }
        }
    }

    /** AC-5: the selection bar recites the selected pesukim and nothing else. */
    @Test
    fun selectionPlaysExactlyTheSelectedPesukim() {
        harness.launchReader()
        val surface = instrumentation.readerSurface()
        instrumentation.installRecitationFixture(surface)
        val rows = device.findObjects(By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_PASUK_TEXT))
        val third = rows[2].visibleCenter

        rows[0].longClick()
        assertTrue(harness.waitForResource(ID_SELECTION_BAR))
        instrumentation.await("the first selection") { surface.controller.selectedPasukNums.size == 1 }
        device.click(third.x, third.y)
        instrumentation.await("two selected pesukim") { surface.controller.selectedPasukNums.size == 2 }
        val selected = instrumentation.onMain { surface.controller.selectedPasukNums.toSet() }

        harness.clickResource(ID_SELECTION_PLAY)
        val heard = surface.collectSpokenPesukim()
        assertEquals(selected, heard)
    }

    private fun PerekReaderSurface.collectSpokenPesukim(): Set<Int> {
        val heard = mutableSetOf<Int>()
        var started = false
        instrumentation.await("selection playback to end") {
            recitation.recitingWord?.let { heard += it.pasuk }
            started = started || playingState == RecitationState.PLAYING
            started && playingState == RecitationState.IDLE
        }
        return heard
    }

}

private fun longestVisiblePasukCenter(
    instrumentation: Instrumentation,
    device: UiDevice,
    surface: PerekReaderSurface,
    library: RecitationLibrary,
): Triple<Int, Int, Int> = instrumentation.onMain {
    val page = surface.carousel.currentPage() as PerekPageContentView
    val track = checkNotNull(library.track(ADAPTIVE_TEST_PEREK_ID))
    page.scrollView.selfAndDescendants().mapNotNull { row ->
        val pasukNum = row.tag as? Int ?: return@mapNotNull null
        val scripture = (row as? ViewGroup)?.getChildAt(0) ?: row
        val xy = IntArray(2)
        scripture.getLocationOnScreen(xy)
        val centerX = xy[0] + scripture.width / 2
        val centerY = xy[1] + scripture.height / 2
        if (centerY in device.displayHeight / 4 until device.displayHeight * 3 / 4) {
            Triple(centerX, centerY, track.wordsOf(pasukNum).size)
        } else {
            null
        }
    }.maxByOrNull { it.third }
} ?: error("no fully usable pasuk row remained visible after scrolling")

private fun AdaptiveDeviceHarness.resource(id: String): UiObject2 {
    assertTrue("$id did not appear", waitForResource(id))
    return device.findObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, id))
}

private fun PerekReaderSurface.pasukRow(pasukNum: Int): TextView? =
    carousel.currentPage()?.findInTree<TextView> {
        it.id == R.id.PasukText && it.tag as? Int == pasukNum
    }
