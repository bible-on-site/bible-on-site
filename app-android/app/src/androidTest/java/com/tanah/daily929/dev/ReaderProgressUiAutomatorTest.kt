package com.tanah.daily929.dev

import android.view.View
import android.view.ViewGroup
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.tanah.daily929.dev.reader.ui.PerekPageContentView
import com.tanah.daily929.dev.reader.ui.PerekReaderController
import com.tanah.daily929.dev.reader.ui.PerekReaderSurface
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import kotlin.math.abs

/** Device evidence for perek-reader AC-10 — word weighting and exact completion geometry. */
@RunWith(AndroidJUnit4::class)
class ReaderProgressUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val harness = AdaptiveDeviceHarness(instrumentation)

    /** AC-10: the position is weighted by stored pasuk words, not by pasuk count. */
    @Test
    fun wordWeightedPositionUsesStoredPasukMetrics() {
        val surface = openProgressReader(WEIGHTED_PEREK_ID)
        val payload = instrumentation.onMain { loadedPayload(surface, WEIGHTED_PEREK_ID) }
        val targetIndex = WEIGHTED_TARGET_PASUK - 1
        val expected = wordsBeforeFraction(payload, WEIGHTED_TARGET_PASUK)
        val pasukCountFraction = targetIndex.toDouble() / payload.progressUnits.size
        assertTrue(
            "the metric fixture no longer distinguishes word weighting",
            abs(expected - pasukCountFraction) > MIN_WEIGHTING_DIVERGENCE,
        )

        scrollToPasukAndAwaitProgress(surface, WEIGHTED_TARGET_PASUK, expected)
        val actual = instrumentation.onMain { progressFraction(surface) }
        assertEquals(expected, actual, PROGRESS_EPSILON)
        assertTrue(
            "progress matched pasuk-count weighting instead of stored word metrics",
            abs(actual - pasukCountFraction) > MIN_WEIGHTING_DIVERGENCE,
        )

        val backscrollExpected = wordsBeforeFraction(payload, WEIGHTED_BACKSCROLL_PASUK)
        scrollToPasukAndAwaitProgress(surface, WEIGHTED_BACKSCROLL_PASUK, backscrollExpected)
        val backscrolled = instrumentation.onMain { progressFraction(surface) }
        assertEquals(backscrollExpected, backscrolled, PROGRESS_EPSILON)
        assertTrue("back-scrolling did not lower the current-position progress", backscrolled < actual)
    }

    /** AC-10: only the final reading-row edge completes the chapter; the blank footer does not. */
    @Test
    fun finalReadingRowEdgeCompletesExactlyBeforeBlankFooter() {
        val surface = openProgressReader(WEIGHTED_PEREK_ID)
        val finalPasuk = instrumentation.onMain {
            loadedPayload(surface, WEIGHTED_PEREK_ID).pesukim.maxOf { it.pasukNum }
        }
        instrumentation.runOnMainSync {
            surface.navigation.showChrome(visible = true, dockVisible = false)
        }
        val geometry = instrumentation.onMain { measureCompletionGeometry(surface, finalPasuk) }
        assertTrue("the long-perek fixture must require scrolling", geometry.completionScrollY > 0)
        assertTrue(
            "the blank footer no longer adds scrollable distance after the final reading row",
            geometry.maxScrollY > geometry.completionScrollY,
        )

        scrollProgressPage(surface, geometry.completionScrollY - 1)
        val beforeEdge = instrumentation.onMain { progressFraction(surface) }
        assertFalse("progress completed one pixel before the final reading edge", beforeEdge >= 1.0)

        scrollProgressPage(surface, geometry.completionScrollY)
        assertEquals(1.0, instrumentation.onMain { progressFraction(surface) }, PROGRESS_EPSILON)

        instrumentation.runOnMainSync {
            surface.navigation.showChrome(visible = true, dockVisible = true)
        }
        val obstructedGeometry = instrumentation.onMain { measureCompletionGeometry(surface, finalPasuk) }
        assertTrue(
            "the floating bottom dock did not move the completion edge",
            obstructedGeometry.completionScrollY > geometry.completionScrollY,
        )
        assertTrue(
            "progress stayed complete while the bottom dock covered the final reading edge",
            instrumentation.onMain { progressFraction(surface) } < 1.0,
        )

        scrollProgressPage(surface, obstructedGeometry.completionScrollY - 1)
        assertTrue(
            "progress completed one pixel before the dock-unobstructed final reading edge",
            instrumentation.onMain { progressFraction(surface) } < 1.0,
        )
        scrollProgressPage(surface, obstructedGeometry.completionScrollY)
        assertEquals(1.0, instrumentation.onMain { progressFraction(surface) }, PROGRESS_EPSILON)
    }

    /** AC-10: a chapter whose reading rows fit on screen is complete at its initial position. */
    @Test
    fun screenSizedPerekCompletesAtInitialPositionWithoutScrolling() {
        val surface = openProgressReader(SHORT_PEREK_ID)
        instrumentation.runOnMainSync {
            surface.navigation.showChrome(visible = true, dockVisible = true)
        }
        awaitProgressFraction(surface, 1.0)
        val initialState = instrumentation.onMain {
            val page = surface.activePage()
            page.scrollView.scrollY to page.scrollProbe.readingEndVisible()
        }
        assertEquals(0, initialState.first)
        assertTrue(initialState.second)
    }

    private fun openProgressReader(perekId: Int): PerekReaderSurface {
        harness.assumeProductShellLane()
        harness.launchReader(perekId)
        val surface = instrumentation.readerSurface()
        instrumentation.await("loaded perek $perekId") {
            val state = surface.controller.loads.loadState(perekId)
            val page = surface.carousel.currentPage() as? PerekPageContentView
            state is PerekReaderController.LoadState.Loaded &&
                state.payload.perekId == perekId &&
                page?.hasPasukRows == true &&
                page.scrollView.height > 0 &&
                (page.scrollView.getChildAt(0)?.height ?: 0) > 0 &&
                !page.isLayoutRequested
        }
        return surface
    }

    private fun scrollToPasukAndAwaitProgress(surface: PerekReaderSurface, pasukNum: Int, expected: Double) {
        instrumentation.runOnMainSync { surface.activePage().scrollToPasuk(pasukNum) }
        instrumentation.await("settled reading progress $expected") {
            abs(progressFraction(surface) - expected) <= PROGRESS_EPSILON &&
                !surface.activePage().landingVerificationActive
        }
    }

    private fun awaitProgressFraction(surface: PerekReaderSurface, expected: Double) {
        instrumentation.await("reading progress $expected") {
            abs(progressFraction(surface) - expected) <= PROGRESS_EPSILON
        }
    }

    private fun scrollProgressPage(surface: PerekReaderSurface, scrollY: Int) {
        instrumentation.runOnMainSync {
            surface.activePage().scrollView.scrollProgrammaticallyTo(0, scrollY)
        }
    }
}

private const val WEIGHTED_PEREK_ID = 143
private const val WEIGHTED_TARGET_PASUK = 11
private const val WEIGHTED_BACKSCROLL_PASUK = 6
private const val SHORT_PEREK_ID = 698
private const val PROGRESS_EPSILON = 0.0001
private const val MIN_WEIGHTING_DIVERGENCE = 0.015

private data class CompletionGeometry(
    val completionScrollY: Int,
    val maxScrollY: Int,
)

private fun PerekReaderSurface.activePage(): PerekPageContentView = carousel.currentPage() as PerekPageContentView

private fun loadedPayload(surface: PerekReaderSurface, perekId: Int): PerekReaderController.PerekPayload {
    val state = surface.controller.loads.loadState(perekId) as? PerekReaderController.LoadState.Loaded
    return checkNotNull(state?.payload)
}

private fun progressFraction(surface: PerekReaderSurface): Double =
    surface.progressFill.privateField<Float>("fraction").toDouble()

private fun wordsBeforeFraction(payload: PerekReaderController.PerekPayload, pasukNum: Int): Double {
    val unit = payload.progressUnits.first { it.key == pasukNum.toString() }
    val totalWords = checkNotNull(payload.totalWords).toDouble()
    return (unit.cumulativeWords - unit.wordCount) / totalWords
}

private fun measureCompletionGeometry(surface: PerekReaderSurface, finalPasuk: Int): CompletionGeometry {
    val page = surface.activePage()
    val scroll = page.scrollView
    val finalRow = page.selfAndDescendants()
        .filterIsInstance<ViewGroup>()
        .filter { it.tag as? Int == finalPasuk }
        .maxBy { contentBottomInScroll(it, scroll) }
    val obstruction = if (surface.bottomBar.visibility == View.VISIBLE) surface.bottomBar.height else 0
    val unobstructedHeight = scroll.height - obstruction
    val completion = (contentBottomInScroll(finalRow, scroll) - unobstructedHeight).coerceAtLeast(0)
    val contentHeight = scroll.getChildAt(0)?.height ?: 0
    return CompletionGeometry(
        completionScrollY = completion,
        maxScrollY = (contentHeight - scroll.height).coerceAtLeast(0),
    )
}

private fun contentBottomInScroll(view: View, boundary: View): Int {
    var bottom = view.height
    var current = view
    while (current != boundary) {
        bottom += current.top
        current = current.parent as View
    }
    return bottom
}
