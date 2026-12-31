package com.tanah.daily929.dev

import android.app.Instrumentation
import android.os.SystemClock
import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Until
import com.tanah.daily929.dev.reader.ui.PerekPageContentView
import com.tanah.daily929.dev.reader.ui.PerekReaderSurface
import io.github.doradsoft.flipbook.FlipBook
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * adaptive-reading#AC-7 device proof that scripture scrolling, overlay surfaces and page
 * turning each own their input explicitly: no surface silently consumes another's gesture.
 * Gallery, selection, wheel and cancellation ownership are covered in
 * PerekIllustrationGalleryUiAutomatorTest, ReaderPagerGestureParityUiAutomatorTest and
 * ReaderPointerUiAutomatorTest; this matrix closes the remaining ownership gaps.
 */
@RunWith(AndroidJUnit4::class)
class ReaderGestureOwnershipUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val harness = AdaptiveDeviceHarness(instrumentation)
    private val device = harness.device

    /** AR-T6: a diagonal drag whose vertical component dominates scrolls scripture and never turns. */
    @Test
    fun verticalDominantDiagonalDragScrollsScriptureWithoutTurning() {
        val surface = openReader()
        val commits = instrumentation.onMain { surface.recordCommits() }
        val bounds = harness.requireBounds("PasukimCollection", ADAPTIVE_CONTENT_TIMEOUT_MS)
        val startX = bounds.centerX().toFloat()
        val startY = bounds.centerY().toFloat()
        val endX = startX + bounds.width() / VERTICAL_DRAG_SLOPE_DIVISOR
        val endY = (bounds.top + bounds.height() / DRAG_MARGIN_DIVISOR).toFloat()
        val scrollBefore = instrumentation.onMain { surface.activePage().scrollView.scrollY }

        diagonalDrag(startX, startY, endX, endY, MotionEvent.ACTION_UP)
        awaitSettled(surface, ADAPTIVE_TEST_PEREK_ID)

        assertEquals(emptyList<Int>(), instrumentation.onMain { commits.toList() })
        val scrollAfter = instrumentation.onMain { surface.activePage().scrollView.scrollY }
        val dragged = startY - endY
        assertTrue(
            "vertical-dominant drag did not scroll scripture: $scrollBefore -> $scrollAfter over ${dragged}px",
            scrollAfter - scrollBefore > dragged / MINIMUM_SCROLL_SHARE,
        )
    }

    /** AR-T6 inverse: a diagonal drag whose horizontal component dominates commits exactly one turn. */
    @Test
    fun horizontalDominantDiagonalDragCommitsOneTurn() {
        val surface = openReader()
        val commits = instrumentation.onMain { surface.recordCommits() }
        val bounds = harness.requireBounds("PasukimCollection", ADAPTIVE_CONTENT_TIMEOUT_MS)
        val margin = bounds.width() / DRAG_EDGE_DIVISOR
        val startX = (bounds.right - margin).toFloat()
        val endX = (bounds.left + margin).toFloat()
        val startY = bounds.centerY().toFloat()
        val endY = startY - bounds.height() / HORIZONTAL_DRAG_SLOPE_DIVISOR

        diagonalDrag(startX, startY, endX, endY, MotionEvent.ACTION_UP)
        awaitSettled(surface, ADAPTIVE_TEST_PEREK_ID + 1)

        assertEquals(
            listOf(ADAPTIVE_TEST_PEREK_ID + 1),
            instrumentation.onMain { commits.toList() },
        )
    }

    /** AR-T10: while the reader search overlay owns the surface, turn keys never reach the pager. */
    @Test
    fun readerSearchOverlayOwnsTurnKeysUntilClosed() {
        val surface = openReader()
        val commits = instrumentation.onMain { surface.recordCommits() }
        instrumentation.runOnMainSync { checkNotNull(surface.searchOverlay).open() }
        assertTrue(
            "reader search panel did not open",
            device.wait(
                Until.hasObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, SEARCH_PANEL)),
                ADAPTIVE_INTERACTION_TIMEOUT_MS,
            ),
        )

        for (key in TURN_KEYS) {
            assertTrue("could not inject key $key", device.pressKeyCode(key))
        }
        device.waitForIdle()
        SystemClock.sleep(KEY_SETTLE_MS)

        assertEquals(emptyList<Int>(), instrumentation.onMain { commits.toList() })
        assertEquals(ADAPTIVE_TEST_PEREK_ID, instrumentation.onMain { surface.displayedPerekId })
        assertTrue(
            "search overlay lost ownership while open",
            device.hasObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, SEARCH_PANEL)),
        )

        instrumentation.runOnMainSync { surface.searchOverlay?.close() }
        assertTrue(
            "reader search panel did not close",
            device.wait(
                Until.gone(By.res(ADAPTIVE_AUTOMATION_PACKAGE, SEARCH_PANEL)),
                ADAPTIVE_INTERACTION_TIMEOUT_MS,
            ),
        )
        assertTrue("could not inject the control key", device.pressKeyCode(KeyEvent.KEYCODE_DPAD_LEFT))
        awaitSettled(surface, ADAPTIVE_TEST_PEREK_ID + 1)
        assertEquals(
            listOf(ADAPTIVE_TEST_PEREK_ID + 1),
            instrumentation.onMain { commits.toList() },
        )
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
                !surface.carousel.isLayoutRequested
        }
    }

    /** Injects a single-finger drag along the straight line to ([endX], [endY]), ending with [end]. */
    private fun diagonalDrag(startX: Float, startY: Float, endX: Float, endY: Float, end: Int) {
        val downTime = SystemClock.uptimeMillis()
        instrumentation.injectReaderTouch(downTime, MotionEvent.ACTION_DOWN, startX, startY)
        try {
            for (step in 1..DRAG_STEPS) {
                val x = startX + (endX - startX) * step / DRAG_STEPS
                val y = startY + (endY - startY) * step / DRAG_STEPS
                instrumentation.injectReaderTouch(downTime, MotionEvent.ACTION_MOVE, x, y)
            }
        } finally {
            instrumentation.injectReaderTouch(downTime, end, endX, endY)
        }
    }
}

private fun PerekReaderSurface.activePage(): PerekPageContentView = carousel.currentPage() as PerekPageContentView

private fun PerekReaderSurface.recordCommits(): List<Int> {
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

private fun Instrumentation.injectReaderTouch(downTime: Long, action: Int, x: Float, y: Float) {
    val event = MotionEvent.obtain(downTime, SystemClock.uptimeMillis(), action, x, y, 0)
    try {
        event.source = InputDevice.SOURCE_TOUCHSCREEN
        assertTrue("Could not inject reader touch action $action", uiAutomation.injectInputEvent(event, true))
    } finally {
        event.recycle()
    }
}

private const val DRAG_STEPS = 8
private const val DRAG_EDGE_DIVISOR = 8
private const val DRAG_MARGIN_DIVISOR = 6
private const val VERTICAL_DRAG_SLOPE_DIVISOR = 10
private const val HORIZONTAL_DRAG_SLOPE_DIVISOR = 8
private const val MINIMUM_SCROLL_SHARE = 4
private const val KEY_SETTLE_MS = 400L
private const val SEARCH_PANEL = "SearchPanel"
private val TURN_KEYS = listOf(
    KeyEvent.KEYCODE_DPAD_LEFT,
    KeyEvent.KEYCODE_DPAD_RIGHT,
    KeyEvent.KEYCODE_PAGE_DOWN,
    KeyEvent.KEYCODE_PAGE_UP,
)
