package com.tanah.daily929.dev

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.widget.ScrollView
import android.widget.TextView
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import com.tanah.daily929.dev.reader.ui.PerekPageContentView
import io.github.doradsoft.flipbook.FlipBook
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import kotlin.math.abs

/** End-to-end evidence that recreation restores the measured line inside a pasuk, not only its row. */
@RunWith(AndroidJUnit4::class)
class ReaderIntraPasukRecreationUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val targetContext = instrumentation.targetContext
    private val targetPackage = targetContext.packageName
    private val device = UiDevice.getInstance(instrumentation)

    /** A deep link lands, scrolls to a middle rendered line, recreates, and returns to the same scroll position. */
    @Test
    fun recreationRestoresTheSameIntraPasukLine() {
        assumeTrue(
            "The product-shell recreation contract runs on internal/production lanes",
            targetPackage.endsWith(".internal") || targetPackage.endsWith(".production"),
        )
        launchDeepLink()
        assertTrue(
            "the reader did not show $CHAPTER_TITLE",
            device.wait(
                Until.hasObject(By.res(AUTOMATION_PACKAGE, ID_PEREK_SOURCE).text(CHAPTER_TITLE)),
                STARTUP_TIMEOUT_MS,
            ) == true,
        )
        assertTrue(
            "the deep link did not land inside the target pasuk",
            waitForTopVisiblePasukPrefix(PASUK_PREFIX, CONTENT_TIMEOUT_MS),
        )
        val original = checkNotNull(instrumentation.resumedActivity()) { "the reader activity did not resume" }
        assertTrue(
            "the deep-link landing did not settle before the reading-position measurement",
            waitForScrollSettled(original, CONTENT_TIMEOUT_MS),
        )
        val measured = scrollToMiddleLine(original)

        val recreated = checkNotNull(instrumentation.recreateAndAwaitResumed(original, STARTUP_TIMEOUT_MS)) {
            "the reader activity did not resume after recreation"
        }
        assertNotSame("recreation reused the destroyed activity instance", original, recreated)
        assertTrue(
            "the recreated reader did not show $CHAPTER_TITLE",
            device.wait(
                Until.hasObject(By.res(AUTOMATION_PACKAGE, ID_PEREK_SOURCE).text(CHAPTER_TITLE)),
                CONTENT_TIMEOUT_MS,
            ) == true,
        )

        val restoredScrollY = checkNotNull(awaitScrollPosition(recreated, measured.scrollY, CONTENT_TIMEOUT_MS)) {
            "the recreated reader never rendered the measured pasuk row"
        }
        assertTrue(
            "recreation restored scrollY=$restoredScrollY instead of the measured intra-pasuk scrollY=" +
                "${measured.scrollY} (line ${measured.lineIndex + 1}/${measured.lineCount})",
            abs(restoredScrollY - measured.scrollY) <= SCROLL_TOLERANCE_PX,
        )
    }

    /** Non-touch viewport movement during verification supersedes the landing instead of being dragged back. */
    @Test
    fun nonTouchMovementCancelsActiveLandingVerification() {
        assumeTrue(
            "The product-shell recreation contract runs on internal/production lanes",
            targetPackage.endsWith(".internal") || targetPackage.endsWith(".production"),
        )
        targetContext.startActivity(
            Intent(Intent.ACTION_VIEW, Uri.parse(DEEP_LINK))
                .setPackage(targetPackage)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK),
        )

        val interruptedScrollY = interruptLandingWhenActive(STARTUP_TIMEOUT_MS)
        assertTrue(
            "no active frame-verified landing accepted the non-touch interruption",
            interruptedScrollY != null,
        )
        val activity = checkNotNull(instrumentation.resumedActivity()) { "the reader activity did not resume" }
        SystemClock.sleep(LANDING_RECOVERY_WINDOW_MS)
        val finalScrollY = currentScrollY(activity)

        assertTrue(
            "the verifier dragged a non-touch movement back toward its landing target: scrollY=$finalScrollY",
            finalScrollY != null &&
                abs(finalScrollY - checkNotNull(interruptedScrollY)) <= NON_TOUCH_SCROLL_TOLERANCE_PX,
        )
        assertTrue(
            "landing verification remained active after user movement",
            !landingVerificationActive(activity),
        )
    }

    private fun launchDeepLink() {
        targetContext.startActivity(
            Intent(Intent.ACTION_VIEW, Uri.parse(DEEP_LINK))
                .setPackage(targetPackage)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK),
        )
        assertTrue(
            "the reader surface did not open",
            device.wait(Until.hasObject(By.res(AUTOMATION_PACKAGE, ID_READER_SURFACE)), STARTUP_TIMEOUT_MS) == true,
        )
        assertTrue(
            "scripture rows did not render",
            device.wait(Until.hasObject(By.res(AUTOMATION_PACKAGE, ID_PASUK_TEXT)), CONTENT_TIMEOUT_MS) == true,
        )
    }

    /** Injects a plain non-touch scroll as soon as frame verification becomes active. */
    private fun interruptLandingWhenActive(timeoutMs: Long): Int? {
        val deadline = SystemClock.uptimeMillis() + timeoutMs
        while (SystemClock.uptimeMillis() < deadline) {
            val activity = instrumentation.resumedActivity()
            if (activity != null) {
                var sawActiveLanding = false
                var interruptedScrollY: Int? = null
                instrumentation.runOnMainSync {
                    val page = currentPage(activity)
                    val scrollView = page?.findViewById<ScrollView>(R.id.PasukimCollection)
                    if (page?.landingVerificationActive == true && scrollView != null) {
                        // scrollTo synchronously publishes the movement callback before returning,
                        // so this same main-thread quantum proves cancellation happened while the
                        // verified landing was active rather than merely after it had completed.
                        // Early inline layout can clamp the probe at either content edge, so move
                        // in whichever direction currently has scroll capacity; a clamped no-op
                        // proves nothing and the poll waits for real content growth instead.
                        val direction = when {
                            scrollView.canScrollVertically(1) -> 1
                            scrollView.canScrollVertically(-1) -> -1
                            else -> 0
                        }
                        if (direction != 0) {
                            val beforeScrollY = scrollView.scrollY
                            scrollView.scrollTo(0, beforeScrollY + direction * NON_TOUCH_INTERRUPT_DELTA_PX)
                            if (scrollView.scrollY != beforeScrollY) {
                                sawActiveLanding = true
                                if (!page.landingVerificationActive) {
                                    interruptedScrollY = scrollView.scrollY
                                }
                            }
                        }
                    }
                }
                if (sawActiveLanding) {
                    return interruptedScrollY
                }
            }
            SystemClock.sleep(ACTIVE_LANDING_POLL_MS)
        }
        return null
    }

    private fun landingVerificationActive(activity: Activity): Boolean {
        var active = false
        instrumentation.runOnMainSync {
            active = currentPage(activity)?.landingVerificationActive == true
        }
        return active
    }

    /** Waits until [prefix] owns the first scripture row beneath the floating title chrome. */
    private fun waitForTopVisiblePasukPrefix(prefix: String, timeoutMs: Long): Boolean {
        val deadline = SystemClock.uptimeMillis() + timeoutMs
        while (SystemClock.uptimeMillis() < deadline) {
            val chromeBottom = device.findObject(By.res(AUTOMATION_PACKAGE, ID_PEREK_SOURCE))
                ?.visibleBounds?.bottom ?: 0
            val visibleRows = device.findObjects(By.res(AUTOMATION_PACKAGE, ID_PASUK_TEXT))
                .filter { it.visibleBounds.width() > 0 && it.visibleBounds.height() > 0 }
                .filter { it.visibleBounds.bottom > chromeBottom }
            val target = visibleRows.firstOrNull { it.text?.startsWith(prefix) == true }
            val topmost = visibleRows.minByOrNull { it.visibleBounds.top }
            if (target != null && target.visibleBounds.top == topmost?.visibleBounds?.top) {
                return true
            }
            SystemClock.sleep(VISIBLE_POLL_MS)
        }
        return false
    }

    /** Scrolls the target row's middle rendered line to the reading edge and returns the reached position. */
    private fun scrollToMiddleLine(activity: Activity): MeasuredScroll {
        var result: Result<MeasuredScroll>? = null
        instrumentation.runOnMainSync {
            result = runCatching {
                val page = currentPage(activity) ?: error("no current reader page")
                val scrollView = page.findViewById<ScrollView>(R.id.PasukimCollection)
                    ?: error("no pasuk ScrollView")
                val row = scriptureRows(scrollView).firstOrNull { it.text?.startsWith(PASUK_PREFIX) == true }
                    ?: error("target pasuk row is not rendered")
                val layout = row.layout ?: error("target pasuk row is not laid out")
                check(layout.lineCount >= MINIMUM_WRAPPED_LINES) {
                    "the target pasuk must wrap for an intra-pasuk fixture; lines=${layout.lineCount}"
                }
                val lineIndex = layout.lineCount / 2
                val rowContentTop = contentTopWithin(row, scrollView)
                val chrome = activity.findViewById<View>(R.id.PerekSource)
                val topInset = chrome?.takeIf { it.visibility == View.VISIBLE }?.height ?: 0
                val maxScroll = (scrollView.getChildAt(0).height - scrollView.height).coerceAtLeast(0)
                val desiredScroll = (
                    rowContentTop + row.totalPaddingTop + layout.getLineTop(lineIndex) - topInset
                    ).coerceIn(0, maxScroll)
                scrollView.scrollTo(0, desiredScroll)
                MeasuredScroll(
                    scrollY = scrollView.scrollY,
                    lineIndex = lineIndex,
                    lineCount = layout.lineCount,
                )
            }
        }
        return checkNotNull(result).getOrThrow()
    }

    /** Waits until the visible reading position stops moving across consecutive frames. */
    private fun waitForScrollSettled(activity: Activity, timeoutMs: Long): Boolean {
        val deadline = SystemClock.uptimeMillis() + timeoutMs
        var previous: Int? = null
        var settledReadings = 0
        while (SystemClock.uptimeMillis() < deadline) {
            val current = currentScrollY(activity)
            if (current != null && current == previous) {
                settledReadings++
            } else {
                settledReadings = if (current == null) 0 else 1
            }
            if (current != null && settledReadings >= SETTLED_READING_COUNT) {
                return true
            }
            previous = current
            SystemClock.sleep(VISIBLE_POLL_MS)
        }
        return false
    }

    /** Waits for the recreated page to render the target row and settle at [expectedScrollY]. */
    private fun awaitScrollPosition(activity: Activity, expectedScrollY: Int, timeoutMs: Long): Int? {
        val deadline = SystemClock.uptimeMillis() + timeoutMs
        var latest: Int? = null
        var matchingReadings = 0
        while (SystemClock.uptimeMillis() < deadline) {
            latest = currentScrollY(activity)
            val close = latest != null && abs(latest - expectedScrollY) <= SCROLL_TOLERANCE_PX
            matchingReadings = if (close) matchingReadings + 1 else 0
            if (close && matchingReadings >= SETTLED_READING_COUNT) {
                return latest
            }
            SystemClock.sleep(VISIBLE_POLL_MS)
        }
        return latest
    }

    private fun currentScrollY(activity: Activity): Int? {
        var scrollY: Int? = null
        instrumentation.runOnMainSync {
            val page = currentPage(activity)
            val scrollView = page?.findViewById<ScrollView>(R.id.PasukimCollection)
            val rendered = scrollView?.let { scroll ->
                scriptureRows(scroll).any { row -> row.text?.startsWith(PASUK_PREFIX) == true }
            }
            scrollY = if (page?.perekId == TARGET_PEREK_ID && rendered == true) scrollView.scrollY else null
        }
        return scrollY
    }


    private data class MeasuredScroll(
        val scrollY: Int,
        val lineIndex: Int,
        val lineCount: Int,
    )

    private companion object {
        private const val AUTOMATION_PACKAGE = "com.tanah.daily929"
        private const val ID_READER_SURFACE = "PerekReaderSurface"
        private const val ID_PEREK_SOURCE = "PerekSource"
        private const val ID_PASUK_TEXT = "PasukText"
        private const val TARGET_PEREK_ID = 310
        private const val CHAPTER_TITLE = "מלכים ב א"
        private const val DEEP_LINK = "https://xn--febl3a.com/929/310?pasuk=6"
        private const val PASUK_PREFIX = "ו "
        private const val MINIMUM_WRAPPED_LINES = 2
        private const val STARTUP_TIMEOUT_MS = 30_000L
        private const val CONTENT_TIMEOUT_MS = 20_000L
        private const val VISIBLE_POLL_MS = 100L
        private const val SETTLED_READING_COUNT = 3
        private const val SCROLL_TOLERANCE_PX = 2
        private const val NON_TOUCH_INTERRUPT_DELTA_PX = 37
        private const val NON_TOUCH_SCROLL_TOLERANCE_PX = 8
        private const val LANDING_RECOVERY_WINDOW_MS = 500L
        private const val ACTIVE_LANDING_POLL_MS = 1L
    }
}


private fun currentPage(activity: Activity): PerekPageContentView? {
    val page = activity.findViewById<PerekPageContentView>(R.id.PerekReadingColumn) ?: return null
    val book = page.parent as? FlipBook
    return (book?.currentPage() as? PerekPageContentView) ?: page
}

private fun scriptureRows(scrollView: ScrollView): List<TextView> {
    val rows = mutableListOf<TextView>()
    fun collect(view: View) {
        if (view is TextView && view.id == R.id.PasukText) {
            rows += view
        }
        val group = view as? ViewGroup ?: return
        for (index in 0 until group.childCount) {
            collect(group.getChildAt(index))
        }
    }
    collect(scrollView)
    return rows
}

/** Accumulates [view]'s content-coordinate top inside [scrollView]. */
private fun contentTopWithin(view: View, scrollView: ScrollView): Int {
    var top = view.top
    var current = view.parent as? View
    while (current != null && current != scrollView) {
        top += current.top
        current = current.parent as? View
    }
    check(current == scrollView) { "pasuk row is outside the measured ScrollView" }
    return top
}
