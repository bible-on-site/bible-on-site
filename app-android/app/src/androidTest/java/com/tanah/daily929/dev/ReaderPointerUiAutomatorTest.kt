package com.tanah.daily929.dev

import android.graphics.Rect
import android.os.Build
import android.os.SystemClock
import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.ScrollView
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Until
import com.tanah.daily929.dev.reader.ui.PerekPageContentView
import com.tanah.daily929.dev.reader.ui.ReaderScrollView
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/** Injects Android mouse events through the real reader and companion window. */
@RunWith(AndroidJUnit4::class)
class ReaderPointerUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val harness = AdaptiveDeviceHarness(instrumentation)
    private val device = harness.device

    /** Pointer tests require the native product shell. */
    @Before
    fun setUp() {
        harness.assumeProductShellLane()
    }

    /** Mouse movement and nonvertical chords leave perek navigation alone. */
    @Test
    fun wheelScrollsScriptureUntilTheEdgeAndStepsExactlyOneUnitPerDetent() {
        harness.launchReader()
        val scroll = currentScroll()
        val bounds = harness.requireBounds(SCRIPTURE_SCROLL)
        mouse(bounds, vertical = -1f)
        assertTrue("wheel did not scroll scripture", scrollOffset(scroll) > 0)
        assertPerek(ADAPTIVE_TEST_PEREK_ID)

        instrumentation.runOnMainSync {
            scroll.scrollTo(0, scroll.getChildAt(0).height)
            assertFalse("test must start the detent at the bottom", scroll.canScrollVertically(1))
        }
        mouse(bounds, horizontal = 1f)
        mouse(bounds, vertical = -1f, modifiers = KeyEvent.META_CTRL_ON)
        mouse(bounds, action = MotionEvent.ACTION_HOVER_MOVE)
        assertPerek(ADAPTIVE_TEST_PEREK_ID)
        mouse(bounds, vertical = -1f)
        assertPerek(ADAPTIVE_TEST_PEREK_ID + 1)
        val nextScroll = currentScroll()
        instrumentation.runOnMainSync { nextScroll.scrollTo(0, 0) }
        mouse(harness.requireBounds(SCRIPTURE_SCROLL), vertical = 1f)
        assertPerek(ADAPTIVE_TEST_PEREK_ID)
    }

    /** A detent at the corpus edge preserves the first perek. */
    @Test
    fun previousWheelAtTheFirstPerekDoesNotWrap() {
        harness.launchReader(perekId = 1)
        mouse(harness.requireBounds(SCRIPTURE_SCROLL), vertical = 1f)
        assertPerek(1)
    }

    /** An edge detent is routed by pointer position rather than the scripture scroll offset. */
    @Test
    fun wheelAtDockedArticleListEdgeTurnsWithoutScrollingScripture() {
        device.withoutStarterRefresh {
            harness.context.withSeededStarterArticles(count = DOCKED_ARTICLE_COUNT) { firstTitle, prefix ->
                harness.launchReader()
                assumeTrue("requires a docked companion", harness.waitForResource(ID_COMPANION_PANE))
                harness.clickResource(ID_ARTICLES_BUTTON)
                val bounds = harness.requireBounds(ID_ARTICLES_COLLECTION)
                val companion = harness.requireBounds(ID_COMPANION_PANE)
                val scriptureBounds = harness.requireBounds(SCRIPTURE_SCROLL)
                assertTrue(companion.contains(bounds.centerX(), bounds.centerY()))
                assertFalse(scriptureBounds.contains(bounds.centerX(), bounds.centerY()))
                assertTrue(
                    "seeded articles did not load",
                    device.wait(Until.hasObject(By.text(firstTitle)), ADAPTIVE_CONTENT_TIMEOUT_MS),
                )
                val firstTop = checkNotNull(articleTop(firstTitle))
                val scripture = currentScroll()
                val before = scrollOffset(scripture)
                mouse(bounds, vertical = -1f)
                assertTrue(
                    "wheel did not scroll the docked list",
                    device.wait({
                        freshAccessibilityRoot()?.let { root ->
                            val after = root.visibleTextTop(firstTitle)
                            after == null || after < firstTop
                        } == true
                    }, ADAPTIVE_CONTENT_TIMEOUT_MS),
                )
                assertPerek(ADAPTIVE_TEST_PEREK_ID)
                assertEquals("wheel scrolled the scripture behind the companion", before, scrollOffset(scripture))

                swipeArticlesToEnd(bounds, "$prefix$DOCKED_ARTICLE_COUNT")
                mouse(bounds, vertical = -1f)
                assertPerek(ADAPTIVE_TEST_PEREK_ID + 1)
            }
        }
    }

    /** Reader-hosted detail owns in-range wheel input and yields only edge overflow to the pager. */
    @Test
    fun wheelAtDockedArticleDetailEdgeTurnsWithoutScrollingScripture() {
        device.withoutStarterRefresh {
            harness.context.withSeededStarterArticles(
                count = DOCKED_ARTICLE_COUNT,
                withDetail = true,
            ) { firstTitle, _ ->
                harness.launchReader()
                assumeTrue("requires a docked companion", harness.waitForResource(ID_COMPANION_PANE))
                harness.clickResource(ID_ARTICLES_BUTTON)
                val row = device.wait(Until.findObject(By.text(firstTitle)), ADAPTIVE_CONTENT_TIMEOUT_MS)
                checkNotNull(row) { "seeded article row did not render" }.click()
                val bounds = harness.requireBounds(ID_ARTICLE_DETAIL, ADAPTIVE_CONTENT_TIMEOUT_MS)
                assertTrue(
                    "seeded article body did not load",
                    device.wait(
                        Until.hasObject(By.textContains(DETAIL_BODY_MARKER)),
                        ADAPTIVE_CONTENT_TIMEOUT_MS,
                    ) == true,
                )
                val scripture = currentScroll()
                val scriptureBefore = scrollOffset(scripture)

                mouse(bounds, vertical = -1f)
                assertTrue(
                    "wheel did not scroll reader-hosted detail",
                    device.wait({ detailScrollY() > 0 }, ADAPTIVE_CONTENT_TIMEOUT_MS),
                )
                assertPerek(ADAPTIVE_TEST_PEREK_ID)
                assertEquals("wheel scrolled the scripture behind detail", scriptureBefore, scrollOffset(scripture))

                val detail = detailScroll()
                instrumentation.runOnMainSync {
                    detail.scrollTo(0, detail.getChildAt(0).height)
                    assertFalse("test must start the detent at the detail bottom", detail.canScrollVertically(1))
                }
                mouse(bounds, vertical = -1f)
                assertPerek(ADAPTIVE_TEST_PEREK_ID + 1)
            }
        }
    }

    private fun swipeArticlesToEnd(bounds: Rect, lastTitle: String) {
        val margin = bounds.height() / 10
        val x = bounds.centerX()
        val last = By.text(lastTitle)
        fun swipeDown() {
            assertTrue(device.swipe(x, bounds.bottom - margin, x, bounds.top + margin, 24))
            device.waitForIdle()
        }
        assertTrue("last seeded article never became visible", (1..DOCKED_ARTICLE_COUNT).any {
            swipeDown()
            device.hasObject(last)
        })
        swipeDown()
        val lastTop = checkNotNull(articleTop(lastTitle))
        swipeDown()
        assertEquals("list had not settled at the bottom edge", lastTop, articleTop(lastTitle))
    }

    private fun assertPerek(expected: Int) {
        val surface = checkNotNull(instrumentation.awaitReaderSurface(ADAPTIVE_CONTENT_TIMEOUT_MS))
        instrumentation.runOnMainSync { assertEquals(expected, surface.displayedPerekId) }
    }

    private fun currentScroll(): ReaderScrollView {
        val surface = checkNotNull(instrumentation.awaitReaderSurface(ADAPTIVE_CONTENT_TIMEOUT_MS))
        var scroll: ReaderScrollView? = null
        instrumentation.runOnMainSync { scroll = (surface.carousel.currentPage() as? PerekPageContentView)?.scrollView }
        return checkNotNull(scroll)
    }

    private fun scrollOffset(scroll: ReaderScrollView): Int {
        var offset = 0
        instrumentation.runOnMainSync { offset = scroll.scrollY }
        return offset
    }

    private fun mouse(
        bounds: Rect,
        vertical: Float = 0f,
        horizontal: Float = 0f,
        modifiers: Int = 0,
        action: Int = MotionEvent.ACTION_SCROLL,
    ) {
        val time = SystemClock.uptimeMillis()
        val pointer = MotionEvent.PointerProperties().apply {
            id = 0
            toolType = MotionEvent.TOOL_TYPE_MOUSE
        }
        val coordinates = MotionEvent.PointerCoords().apply {
            x = bounds.centerX().toFloat()
            y = bounds.centerY().toFloat()
            setAxisValue(MotionEvent.AXIS_VSCROLL, vertical)
            setAxisValue(MotionEvent.AXIS_HSCROLL, horizontal)
        }
        val event = MotionEvent.obtain(
            time, time, action, 1, arrayOf(pointer), arrayOf(coordinates), modifiers, 0,
            1f, 1f, 0, 0, InputDevice.SOURCE_MOUSE, 0,
        )
        try {
            assertTrue("mouse input injection failed", instrumentation.uiAutomation.injectInputEvent(event, true))
        } finally {
            event.recycle()
        }
        instrumentation.waitForIdleSync()
    }
}

private const val SCRIPTURE_SCROLL = "PasukimCollection"
private const val DOCKED_ARTICLE_COUNT = 20
private const val DETAIL_BODY_MARKER = "גוף מאמר הבדיקה קטע 1"

private fun ReaderPointerUiAutomatorTest.detailScroll(): ScrollView {
    val instrumentation = InstrumentationRegistry.getInstrumentation()
    var detail: ScrollView? = null
    instrumentation.runOnMainSync {
        val root = instrumentation.resumedActivity()?.window?.decorView?.rootView
        detail = root?.findViewById<ScrollView>(R.id.ArticleDetailContent)
    }
    return checkNotNull(detail) { "Article detail ScrollView missing" }
}

private fun ReaderPointerUiAutomatorTest.detailScrollY(): Int {
    val instrumentation = InstrumentationRegistry.getInstrumentation()
    val detail = detailScroll()
    var scrollY = 0
    instrumentation.runOnMainSync { scrollY = detail.scrollY }
    return scrollY
}

private fun ReaderPointerUiAutomatorTest.articleTop(title: String): Int? =
    freshAccessibilityRoot()?.visibleTextTop(title)

private fun ReaderPointerUiAutomatorTest.freshAccessibilityRoot(): AccessibilityNodeInfo? =
    InstrumentationRegistry.getInstrumentation().uiAutomation.run {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) clearCache()
        rootInActiveWindow
    }

private fun AccessibilityNodeInfo.visibleTextTop(title: String): Int? {
    if (isVisibleToUser && text?.toString() == title) return Rect().also(::getBoundsInScreen).top
    return (0 until childCount).firstNotNullOfOrNull { getChild(it)?.visibleTextTop(title) }
}
