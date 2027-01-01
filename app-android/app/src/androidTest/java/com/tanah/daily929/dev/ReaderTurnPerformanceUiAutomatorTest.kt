package com.tanah.daily929.dev

import android.view.View
import android.view.ViewTreeObserver
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.tanah.daily929.dev.reader.ui.PerekPageContentView
import com.tanah.daily929.dev.reader.ui.PerekReaderSurface
import io.github.doradsoft.flipbook.FlipBook
import java.util.concurrent.CopyOnWriteArrayList
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import kotlin.math.roundToLong

/** Device evidence for perek-turn input latency, rapid-turn continuity, and last-learnt persistence. */
@RunWith(AndroidJUnit4::class)
class ReaderTurnPerformanceUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val harness = AdaptiveDeviceHarness(instrumentation)
    private val device = harness.device

    /** AC-2: two rapid turns commit in order, render the long target within one frame, and persist it. */
    @Test
    fun rapidTurnsIntoALongPerekStayWithinOneFrameAndPersistLastLearnt() {
        harness.assumeProductShellLane()
        harness.launchReader(START_PEREK)
        val surface = instrumentation.readerSurface()
        awaitSettled(surface, START_PEREK)
        val previousLastLearnt = instrumentation.onMain { surface.preferences.lastLearntPerek }
        val probe = instrumentation.onMain { TurnPerformanceProbe(surface).apply { install() } }
        var persistedLastLearnt: Int? = null
        try {
            swipeForward()
            swipeForward()
            awaitSettled(surface, TARGET_PEREK)
            persistedLastLearnt = instrumentation.onMain { surface.preferences.lastLearntPerek }
        } finally {
            instrumentation.runOnMainSync {
                probe.uninstall()
                surface.preferences.lastLearntPerek = previousLastLearnt
            }
        }

        assertEquals(listOf(FIRST_TURN_PEREK, TARGET_PEREK), probe.commits.toList())
        assertEquals(TARGET_PEREK, persistedLastLearnt)
        val frameBudget = probe.frameBudgetNanos
        assertTrue(
            "a turn commit blocked the input thread for ${probe.maxCommitCostNanos}ns " +
                "(commits=${probe.commitCostsNanos})",
            probe.maxCommitCostNanos in 0..frameBudget,
        )
        val latency = probe.targetContentVisibleNanos - probe.targetCommitNanos
        assertTrue(
            "visible long-target content reached the frame after its turn commit after ${latency}ns",
            latency in 0..frameBudget,
        )
    }

    private fun swipeForward() {
        val viewport = harness.requireBounds("PasukimCollection")
        val margin = viewport.width() / SWIPE_MARGIN_DIVISOR
        val y = viewport.centerY()
        assertTrue(
            "could not swipe toward the next perek",
            device.swipe(viewport.right - margin, y, viewport.left + margin, y, SWIPE_STEPS),
        )
    }

    private fun awaitSettled(surface: PerekReaderSurface, perek: Int) {
        instrumentation.await("centered perek $perek") {
            val page = surface.carousel.currentPage()
            surface.carousel.position == perek && surface.displayedPerekId == perek &&
                page is PerekPageContentView && page.perekId == perek && page.left == 0 && page.translationX == 0f &&
                page.readingRenderComplete &&
                page.importantForAccessibility != View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS &&
                !surface.carousel.isLayoutRequested
        }
    }

    /** Main-thread cost and first-frame observer for the two-turn target. */
    private class TurnPerformanceProbe(private val surface: PerekReaderSurface) {
        val commits = CopyOnWriteArrayList<Int>()
        val commitCostsNanos = CopyOnWriteArrayList<Pair<Int, Long>>()
        val frameBudgetNanos = (NANOS_PER_SECOND / (surface.display?.refreshRate ?: DEFAULT_REFRESH_RATE)).roundToLong()
        var maxCommitCostNanos = 0L
            private set
        var targetCommitNanos = 0L
            private set
        var targetContentVisibleNanos = 0L
            private set

        private val originalAdapter = checkNotNull(surface.carousel.adapter)
        private val preDrawListener = ViewTreeObserver.OnPreDrawListener {
            val active = surface.carousel.currentPage() as? PerekPageContentView
            if (targetContentVisibleNanos == 0L && targetCommitNanos != 0L) {
                if (active?.perekId == TARGET_PEREK && active.hasReadingContent) {
                    targetContentVisibleNanos = System.nanoTime()
                }
            }
            true
        }

        fun install() {
            surface.carousel.adapter = object : FlipBook.PageAdapter by originalAdapter {
                override fun onPositionCommitted(position: Int) {
                    val started = System.nanoTime()
                    originalAdapter.onPositionCommitted(position)
                    val cost = System.nanoTime() - started
                    maxCommitCostNanos = maxOf(maxCommitCostNanos, cost)
                    commitCostsNanos.add(position to cost)
                    commits.add(position)
                    if (position == TARGET_PEREK) {
                        targetCommitNanos = System.nanoTime()
                        val active = surface.carousel.currentPage() as? PerekPageContentView
                        if (active?.perekId == TARGET_PEREK && active.hasReadingContent) {
                            targetContentVisibleNanos = targetCommitNanos
                        }
                    }
                }
            }
            surface.viewTreeObserver.addOnPreDrawListener(preDrawListener)
        }

        fun uninstall() {
            surface.viewTreeObserver.removeOnPreDrawListener(preDrawListener)
            surface.carousel.adapter = originalAdapter
        }
    }

    private companion object {
        const val START_PEREK = 684
        const val FIRST_TURN_PEREK = 685
        const val TARGET_PEREK = 686
        const val SWIPE_MARGIN_DIVISOR = 5
        const val SWIPE_STEPS = 8
        const val NANOS_PER_SECOND = 1_000_000_000.0
        const val DEFAULT_REFRESH_RATE = 60f
    }
}
