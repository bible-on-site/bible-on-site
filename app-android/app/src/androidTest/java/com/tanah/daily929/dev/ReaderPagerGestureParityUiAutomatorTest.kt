package com.tanah.daily929.dev

import android.app.Instrumentation
import android.os.SystemClock
import android.view.InputDevice
import android.view.MotionEvent
import android.view.View
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Until
import androidx.test.uiautomator.waitForStableInActiveWindow
import com.tanah.daily929.dev.reader.model.PasukViewportAnchor
import com.tanah.daily929.dev.reader.ui.PerekPageContentView
import com.tanah.daily929.dev.reader.ui.PerekReaderSurface
import com.tanah.daily929.dev.recitation.RecitationState
import io.github.doradsoft.flipbook.FlipBook
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import kotlin.math.abs

/** Covers interrupted reader turns and live reduced-motion pager geometry. */
@RunWith(AndroidJUnit4::class)
class ReaderPagerGestureParityUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val harness = AdaptiveDeviceHarness(instrumentation)
    private val device = harness.device
    private val previousScales = linkedMapOf<String, String>()
    private var restoreRecording = false
    private var previousAutoScroll: Boolean? = null

    /** Restores the animation settings and any recording fixture used by the test. */
    @After
    fun tearDown() {
        for ((name, value) in previousScales) {
            val command = if (value == "null") "settings delete global $name" else "settings put global $name $value"
            device.executeShellCommand(command)
        }
        if (restoreRecording) {
            val surface = instrumentation.readerSurface()
            instrumentation.onMain { previousAutoScroll?.let { surface.preferences.recitationAutoScroll = it } }
            instrumentation.resetRecitationState()
        }
    }

    /** AC-5: cancellation preserves canonical state; releasing the same drag commits once. */
    @Test
    fun cancelledTurnPreservesAnchorSelectionAndPlaybackButCompletedTurnResetsThem() {
        val surface = openReader()
        val commits = instrumentation.onMain { surface.recordPagerCommits() }
        restoreRecording = true
        instrumentation.installRecitationFixture(surface, RecitationFixtureOptions(wordMs = FIXTURE_WORD_MS))
        instrumentation.onMain {
            previousAutoScroll = surface.preferences.recitationAutoScroll
            surface.preferences.recitationAutoScroll = false
        }
        harness.clickResource(ID_HEADER_PLAY)
        instrumentation.await("chapter playback") { surface.playingState == RecitationState.PLAYING }
        instrumentation.onMain {
            surface.controller.toggleSelection(SELECTED_PASUK)
            surface.activePage().scrollToPasuk(SELECTED_PASUK)
        }
        instrumentation.await("non-initial verse anchor") {
            (surface.activePage().scrollProbe.measureScrollAnchor()?.pasukNum ?: 0) > 1
        }
        awaitSettled(surface, ADAPTIVE_TEST_PEREK_ID)
        val before = instrumentation.onMain { surface.pagerReadingState() }
        assertEquals(setOf(SELECTED_PASUK), before.selection)
        assertEquals(RecitationState.PLAYING, before.playback)

        drag(surface, forward = true, end = MotionEvent.ACTION_CANCEL)
        awaitSettled(surface, before.perek)
        assertEquals(before, instrumentation.onMain { surface.pagerReadingState() })
        assertEquals(emptyList<Int>(), instrumentation.onMain { commits.toList() })

        drag(surface, forward = true, end = MotionEvent.ACTION_UP)
        awaitSettled(surface, before.perek + 1)
        instrumentation.await("next perek's first verse") {
            surface.activePage().scrollProbe.measureScrollAnchor()?.pasukNum == 1
        }
        val after = instrumentation.onMain { surface.pagerReadingState() }
        assertEquals(listOf(before.perek + 1), instrumentation.onMain { commits.toList() })
        assertTrue("A completed turn retained the old selection", after.selection.isEmpty())
        assertEquals(RecitationState.IDLE, after.playback)
    }

    /** AC-7: once long-press selection owns a drag, horizontal motion cannot become a perek turn. */
    @Test
    fun dragBeginningWithPasukSelectionNeverCommitsTurn() {
        val surface = openReader()
        val commits = instrumentation.onMain { surface.recordPagerCommits() }
        val row = checkNotNull(
            device.wait(
                Until.findObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_PASUK_TEXT)),
                ADAPTIVE_CONTENT_TIMEOUT_MS,
            ),
        ) { "No scripture row rendered" }
        val bounds = row.visibleBounds
        val startX = bounds.centerX().toFloat()
        val finishX = (bounds.left + bounds.width() / DRAG_EDGE_DIVISOR).toFloat()
        val y = bounds.centerY().toFloat()
        val downTime = SystemClock.uptimeMillis()

        instrumentation.injectPagerTouch(downTime, MotionEvent.ACTION_DOWN, startX, y)
        try {
            assertTrue(
                "long press did not enter pasuk selection while the finger stayed down",
                device.wait(
                    Until.hasObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_SELECTION_BAR)),
                    LONG_PRESS_TIMEOUT_MS,
                ) == true,
            )
            for (step in 1..DRAG_STEPS) {
                val x = startX + (finishX - startX) * step / DRAG_STEPS
                instrumentation.injectPagerTouch(downTime, MotionEvent.ACTION_MOVE, x, y)
            }
        } finally {
            instrumentation.injectPagerTouch(downTime, MotionEvent.ACTION_UP, finishX, y)
        }

        awaitSettled(surface, ADAPTIVE_TEST_PEREK_ID)
        assertEquals(emptyList<Int>(), instrumentation.onMain { commits.toList() })
        assertTrue(
            "selection was lost during the horizontal drag",
            instrumentation.onMain { surface.controller.selectionActive },
        )
        assertTrue(
            "selection did not remain visible after the drag",
            device.hasObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_SELECTION_BAR)),
        )
        if (device.hasObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, SELECTION_BACK_BUTTON))) {
            harness.clickResource(SELECTION_BACK_BUTTON)
        }
    }

    /** AC-8: both RTL turns slide under the finger and settle without a release animation. */
    @Test
    fun reducedMotionUsesFlatSlidesAndSettlesImmediatelyInBothDirections() {
        for (name in ANIMATION_SCALES) {
            previousScales[name] = device.executeShellCommand("settings get global $name").trim()
            device.executeShellCommand("settings put global $name 0")
            assertEquals("0", device.executeShellCommand("settings get global $name").trim())
        }
        val surface = openReader()
        val start = ADAPTIVE_TEST_PEREK_ID
        for ((source, target) in listOf(start to start + 1, start + 1 to start)) {
            val forward = target > source
            drag(surface, forward, end = MotionEvent.ACTION_UP)
            instrumentation.onMain {
                assertEquals("Reduced motion should commit on release", target, surface.carousel.position)
                assertFlatPage(surface.activePage(), 0f, surface.carousel.width)
            }
            awaitSettled(surface, target)
        }
    }

    private fun openReader(): PerekReaderSurface {
        harness.assumeProductShellLane()
        harness.launchReader()
        return instrumentation.readerSurface().also { awaitSettled(it, ADAPTIVE_TEST_PEREK_ID) }
    }

    private fun awaitSettled(surface: PerekReaderSurface, perek: Int) {
        instrumentation.await("centered perek $perek") {
            val page = surface.carousel.currentPage()
            surface.carousel.position == perek && surface.displayedPerekId == perek &&
                page is PerekPageContentView && page.perekId == perek && page.left == 0 &&
                page.importantForAccessibility != View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS &&
                !surface.carousel.isLayoutRequested
        }
        assertFalse(
            "Reader accessibility tree did not stabilize",
            device.waitForStableInActiveWindow(requireStableScreenshot = false).isTimeout,
        )
    }

    private fun drag(surface: PerekReaderSurface, forward: Boolean, end: Int) {
        val bounds = harness.requireBounds("PasukimCollection")
        val margin = bounds.width() / 8f
        val edges = (bounds.right - margin) to (bounds.left + margin)
        val (start, finish) = if (forward) edges else edges.second to edges.first
        val y = bounds.exactCenterY()
        val downTime = SystemClock.uptimeMillis()
        instrumentation.injectPagerTouch(downTime, MotionEvent.ACTION_DOWN, start, y)
        try {
            for (step in 1..DRAG_STEPS) {
                val x = start + (finish - start) * step / DRAG_STEPS
                instrumentation.injectPagerTouch(downTime, MotionEvent.ACTION_MOVE, x, y)
                if (step > 1) instrumentation.onMain { surface.assertFlatDrag(forward) }
            }
            instrumentation.onMain {
                assertTrue(
                    "Drag did not cross the distance threshold",
                    abs(visualLeft(surface.activePage())) > surface.carousel.width / 4,
                )
            }
        } finally {
            instrumentation.injectPagerTouch(downTime, end, finish, y)
        }
    }
}

private data class PagerReadingState(
    val perek: Int,
    val anchor: PasukViewportAnchor,
    val selection: Set<Int>,
    val playback: RecitationState,
)

private fun PerekReaderSurface.activePage(): PerekPageContentView = carousel.currentPage() as PerekPageContentView

private fun PerekReaderSurface.pagerReadingState() = PagerReadingState(
    displayedPerekId,
    checkNotNull(activePage().scrollProbe.measureScrollAnchor()),
    controller.selectedPasukNums.toSet(),
    playingState,
)

private fun PerekReaderSurface.recordPagerCommits(): List<Int> {
    val commits = mutableListOf<Int>()
    val adapter = checkNotNull(carousel.adapter)
    carousel.adapter = object : FlipBook.PageAdapter by adapter {
        override fun onPositionCommitted(position: Int) {
            commits.add(position)
            adapter.onPositionCommitted(position)
        }
    }
    return commits
}

private fun PerekReaderSurface.assertFlatDrag(forward: Boolean) {
    val page = activePage()
    val width = carousel.width
    val direction = if (forward) 1 else -1
    val next = checkNotNull(carousel.pageAt(displayedPerekId + direction))
    assertEquals("Drag committed before release", displayedPerekId, carousel.position)
    val visual = visualLeft(page)
    assertTrue("Active page did not follow the drag", visual * direction in -(width - 1).toFloat()..-1f)
    assertFlatPage(page, visual, width)
    assertFlatPage(next, visual + direction * width, width, roundingTolerance = 1f)
}

/** The pager relocates pages through translations during gesture motion; the visual edge is layout plus translation. */
private fun visualLeft(page: View): Float = page.left + page.translationX

private fun assertFlatPage(page: View, expectedVisualLeft: Float, width: Int, roundingTolerance: Float = 0f) {
    val visual = visualLeft(page)
    assertTrue(
        "Page visual left was $visual, expected $expectedVisualLeft within $roundingTolerance px " +
            "(layout left ${page.left}, translationX ${page.translationX})",
        abs(visual - expectedVisualLeft) <= roundingTolerance,
    )
    assertEquals(0, page.top)
    assertEquals(width, page.width)
    assertEquals("Pager rotated the page instead of a flat slide", 0f, page.rotation, 0f)
    assertEquals("Pager tilted the page instead of a flat slide", 0f, page.rotationX, 0f)
    assertEquals("Pager tilted the page instead of a flat slide", 0f, page.rotationY, 0f)
    assertEquals("Pager scaled the page instead of a flat slide", 1f, page.scaleX, 0f)
    assertEquals("Pager scaled the page instead of a flat slide", 1f, page.scaleY, 0f)
}

private fun Instrumentation.injectPagerTouch(downTime: Long, action: Int, x: Float, y: Float) {
    val event = MotionEvent.obtain(downTime, SystemClock.uptimeMillis(), action, x, y, 0)
    try {
        event.source = InputDevice.SOURCE_TOUCHSCREEN
        assertTrue("Could not inject pager touch action $action", uiAutomation.injectInputEvent(event, true))
    } finally {
        event.recycle()
    }
}

private val ANIMATION_SCALES = listOf("window_animation_scale", "transition_animation_scale", "animator_duration_scale")
private const val SELECTED_PASUK = 8
private const val FIXTURE_WORD_MS = 500.0
private const val DRAG_STEPS = 6
private const val DRAG_EDGE_DIVISOR = 8
private const val LONG_PRESS_TIMEOUT_MS = 2_000L
private const val SELECTION_BACK_BUTTON = "SelectionBackButton"
