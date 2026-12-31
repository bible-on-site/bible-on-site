package com.tanah.daily929.dev

import android.os.SystemClock
import android.view.View
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.tanah.daily929.dev.reader.ui.PerekPageContentView
import com.tanah.daily929.dev.reader.ui.PerekReaderSurface
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/** perek-reader AC-14 against the real packaged commentary metrics and rendered inline blocks. */
@RunWith(AndroidJUnit4::class)
class PerushimProgressUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val harness = AdaptiveDeviceHarness(instrumentation)

    /** Skips lanes without the product shell. */
    @Before
    fun setUp() = harness.assumeProductShellLane()

    /** The validated commentary axis interpolates through realized blocks, completes, and hides in tikkun. */
    @Test
    fun completeMetricsAdvanceInlineCommentaryProgressAndTikkunHidesIt() {
        harness.launchReader()
        PerushimAcceptanceFixtures.installPerushimPackFromReader(harness)
        PerushimAcceptanceFixtures.returnToReader(harness)
        PerushimAcceptanceFixtures.openPerushimSelector(harness)
        PerushimAcceptanceFixtures.selectFirstInlinePerush(harness)
        val surface = instrumentation.readerSurface()
        awaitMeasuredInlineAxis(surface)

        val initial = progressFraction(surface)
        val advanced = scrollUntilProgressAdvances(surface, initial)
        assertTrue(
            "commentary progress did not advance beyond its initial fraction $initial",
            advanced > initial + PROGRESS_EPSILON,
        )
        assertTrue(
            "commentary progress jumped straight to completion instead of interpolating rendered blocks",
            advanced < COMPLETE_FRACTION,
        )

        scrollReaderToEnd(surface)
        instrumentation.await("the reading-content end") {
            surface.perushimChrome.progressHairline.view.privateField<Float>("fraction") >= COMPLETE_FRACTION
        }
        assertEquals(1f, progressFraction(surface), PROGRESS_EPSILON)

        instrumentation.runOnMainSync {
            if (!surface.controller.modes.tikkunKorimEnabled) {
                surface.controller.modes.toggleTikkunKorim()
            }
        }
        assertTrue(
            "the continuous tikkun flow did not render",
            harness.waitForResource("TikkunText", ADAPTIVE_CONTENT_TIMEOUT_MS),
        )
        instrumentation.await("the commentary axis to hide in tikkun") {
            surface.perushimChrome.progressHairline.view.visibility != View.VISIBLE
        }
        assertTrue(
            "the scripture progress axis did not stay live in tikkun",
            harness.waitForResource("ReadingProgressBar", ADAPTIVE_INTERACTION_TIMEOUT_MS),
        )
    }

    private fun awaitMeasuredInlineAxis(surface: PerekReaderSurface) {
        instrumentation.await("the validated inline commentary axis") {
            val page = surface.carousel.currentPage() as? PerekPageContentView
            page?.inlineContentSettled == true &&
                surface.perushimChrome.progressHairline.view.visibility == View.VISIBLE
        }
    }

    private fun scrollUntilProgressAdvances(surface: PerekReaderSurface, initial: Float): Float {
        var fraction = initial
        var previousScrollY = -1
        var steps = 0
        while (steps < MAX_PROGRESS_SCROLL_STEPS && fraction <= initial + PROGRESS_EPSILON) {
            steps++
            val scrollY = scrollReaderByViewport(surface)
            if (scrollY == previousScrollY) {
                break
            }
            previousScrollY = scrollY
            val deadline = SystemClock.uptimeMillis() + PROGRESS_POLL_TIMEOUT_MS
            while (SystemClock.uptimeMillis() < deadline && fraction <= initial + PROGRESS_EPSILON) {
                fraction = progressFraction(surface)
                if (fraction <= initial + PROGRESS_EPSILON) {
                    SystemClock.sleep(PROGRESS_POLL_MS)
                }
            }
        }
        return fraction
    }

    private fun scrollReaderByViewport(surface: PerekReaderSurface): Int {
        var scrollY = 0
        instrumentation.runOnMainSync {
            val page = checkNotNull(surface.carousel.currentPage() as? PerekPageContentView) {
                "the current perek page did not attach"
            }
            val scroll = page.scrollView
            scroll.scrollProgrammaticallyTo(0, scroll.scrollY + scroll.height * 3 / 4)
            scrollY = scroll.scrollY
        }
        return scrollY
    }

    private fun scrollReaderToEnd(surface: PerekReaderSurface) {
        instrumentation.runOnMainSync {
            val page = checkNotNull(surface.carousel.currentPage() as? PerekPageContentView) {
                "the current perek page did not attach"
            }
            val scroll = page.scrollView
            val content = checkNotNull(scroll.getChildAt(0)) { "the reading column did not attach" }
            scroll.scrollProgrammaticallyTo(0, (content.height - scroll.height).coerceAtLeast(0))
        }
    }

    private fun progressFraction(surface: PerekReaderSurface): Float = instrumentation.onMain {
        surface.perushimChrome.progressHairline.view.privateField("fraction")
    }

    private companion object {
        private const val MAX_PROGRESS_SCROLL_STEPS = 8
        private const val PROGRESS_POLL_TIMEOUT_MS = 1_000L
        private const val PROGRESS_POLL_MS = 25L
        private const val PROGRESS_EPSILON = 0.001f
        private const val COMPLETE_FRACTION = 1f - PROGRESS_EPSILON
    }
}
