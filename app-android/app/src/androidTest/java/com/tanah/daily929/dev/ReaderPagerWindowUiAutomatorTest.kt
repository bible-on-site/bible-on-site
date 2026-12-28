package com.tanah.daily929.dev

import android.app.Instrumentation
import android.view.View
import android.view.ViewTreeObserver
import android.widget.TextView
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.waitForStableInActiveWindow
import com.tanah.daily929.dev.reader.ui.PerekPageContentView
import com.tanah.daily929.dev.reader.ui.PerekReaderSurface
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Covers the bounded page window and accessibility exposure in adaptive-reading AR-S10. */
@RunWith(AndroidJUnit4::class)
class ReaderPagerWindowUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val harness = AdaptiveDeviceHarness(instrumentation)
    private val device = harness.device

    /** Checks the native reader during twenty consecutive RTL touch turns. */
    @Test
    fun rapidAdjacentTurnsKeepOnlyTheActivePerekAccessibleInAThreePageWindow() {
        harness.launchReader(START_PEREK)
        val surface = checkNotNull(instrumentation.awaitReaderSurface(ADAPTIVE_CONTENT_TIMEOUT_MS))
        val probe = PagerWindowProbe(surface)
        instrumentation.runOnMainSync { surface.viewTreeObserver.addOnPreDrawListener(probe) }
        try {
            assertEquals(1..929, surface.carousel.pageRange)
            instrumentation.awaitPagerPage(surface, START_PEREK)
            assertAccessibleScripture(surface)
            val viewport = harness.requireBounds("PasukimCollection")
            val margin = viewport.width() / 5
            val y = viewport.centerY()
            for (expected in START_PEREK + 1..START_PEREK + TURN_COUNT) {
                assertTrue(
                    "Could not swipe toward perek $expected",
                    device.swipe(viewport.right - margin, y, viewport.left + margin, y, SWIPE_STEPS),
                )
                instrumentation.awaitPagerPage(surface, expected)
            }
            assertAccessibleScripture(surface)
        } finally {
            instrumentation.runOnMainSync { surface.viewTreeObserver.removeOnPreDrawListener(probe) }
        }
        assertTrue("Realized page count peaked at ${probe.peakPages}", probe.peakPages in 1..MAX_PAGES)
        assertNull("A parked perek was exposed during a frame", probe.exposedParkedPerek)
    }

    private fun assertAccessibleScripture(surface: PerekReaderSurface) {
        assertFalse(
            "Reader accessibility tree did not stabilize",
            device.waitForStableInActiveWindow(requireStableScreenshot = false).isTimeout,
        )
        var expectedHeader: String? = null
        instrumentation.runOnMainSync {
            expectedHeader = surface.carousel.currentPage()?.findViewById<TextView>(R.id.PerekHeader)?.text?.toString()
        }
        val scrolls = device.findObjects(By.res(ADAPTIVE_AUTOMATION_PACKAGE, "PasukimCollection"))
        assertEquals("Exactly one scripture scroll should be exposed", 1, scrolls.size)
        val active = scrolls.single()
        val headers = active.findObjects(By.res(ADAPTIVE_AUTOMATION_PACKAGE, "PerekHeader"))
        assertEquals(listOf(checkNotNull(expectedHeader)), headers.map { it.text })
        assertTrue(
            "The active perek has no accessible verses",
            active.hasObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_PASUK_TEXT)),
        )
    }
}

private class PagerWindowProbe(private val surface: PerekReaderSurface) : ViewTreeObserver.OnPreDrawListener {
    var peakPages = 0
        private set
    var exposedParkedPerek: Int? = null
        private set

    override fun onPreDraw(): Boolean {
        val pager = surface.carousel
        peakPages = maxOf(peakPages, pager.childCount)
        pager.forEachPage { perek, page ->
            if (perek != pager.position &&
                page.importantForAccessibility != View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
            ) {
                exposedParkedPerek = perek
            }
        }
        return true
    }
}

private fun Instrumentation.awaitPagerPage(surface: PerekReaderSurface, expected: Int) {
    val settled = CountDownLatch(1)
    val pager = surface.carousel
    val listener = ViewTreeObserver.OnPreDrawListener {
        val active = pager.currentPage() as? PerekPageContentView
        val expectedCommitted = pager.position == expected && surface.displayedPerekId == expected
        val activePlaced = active?.perekId == expected && active.left == 0
        if (!pager.isLayoutRequested && expectedCommitted && activePlaced) {
            settled.countDown()
        }
        true
    }
    runOnMainSync {
        surface.viewTreeObserver.addOnPreDrawListener(listener)
        // Also sample an already-settled page; it may not have another frame queued.
        listener.onPreDraw()
    }
    try {
        assertTrue(
            "Perek $expected did not settle",
            settled.await(ADAPTIVE_INTERACTION_TIMEOUT_MS, TimeUnit.MILLISECONDS),
        )
    } finally {
        runOnMainSync { surface.viewTreeObserver.removeOnPreDrawListener(listener) }
    }
}

private const val START_PEREK = 11
private const val TURN_COUNT = 20
private const val MAX_PAGES = 3
private const val SWIPE_STEPS = 12
