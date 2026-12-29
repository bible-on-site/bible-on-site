package com.tanah.daily929.dev

import android.os.SystemClock
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.tanah.daily929.dev.analytics.AndroidAnalytics
import com.tanah.daily929.dev.analytics.ScreenViewEmitter
import java.util.Collections
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/** End-to-end logical screen capture for the reader deep-link, swipe, articles panel and Back chain. */
@RunWith(AndroidJUnit4::class)
class AnalyticsCaptureUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val harness = AdaptiveDeviceHarness(instrumentation)
    private val device = harness.device
    private val events = Collections.synchronizedList(mutableListOf<Map<String, Any>>())

    /** Installs the logical capture override before each launch while preserving the lane gate. */
    @Before
    fun setUp() {
        harness.assumeProductShellLane()
        events.clear()
        AndroidAnalytics.configureForTests {
            ScreenViewEmitter { params -> events.add(LinkedHashMap(params)) }
        }
    }

    /** Clears the capture override so later instrumentation suites stay suppressed by the E2E marker. */
    @After
    fun tearDown() = AndroidAnalytics.resetForTests()

    /** An ordinary launcher cold start reports exactly one canonical Home visit. */
    @Test
    fun homeStartupEmitsOneCanonicalHomeScreen() {
        harness.launchHome()
        awaitScreenClassCount(HOME_PATH, 1)
        instrumentation.waitForIdleSync()

        val captured = synchronized(events) { events.toList() }
        assertEquals(listOf(HOME_PATH), captured.map { it[SCREEN_CLASS_KEY] })
        assertEquals(listOf(HOME_PAGE_TYPE), captured.map { it[SCREEN_TYPE_KEY] })
    }

    /** Activity recreation restores Home without reporting its unchanged logical screen again. */
    @Test
    fun activityRecreationDoesNotDuplicateTheVisibleScreen() {
        harness.launchHome()
        awaitScreenClassCount(HOME_PATH, 1)

        val original = checkNotNull(instrumentation.resumedActivity()) { "home activity did not resume" }
        val recreated = checkNotNull(instrumentation.recreateAndAwaitResumed(original, ADAPTIVE_STARTUP_TIMEOUT_MS)) {
            "home activity did not resume after recreation"
        }
        assertNotSame("recreation reused the destroyed activity instance", original, recreated)
        assertTrue("home did not restore", harness.waitForResource(ID_HOME_SCROLL, ADAPTIVE_CONTENT_TIMEOUT_MS))
        instrumentation.waitForIdleSync()

        val captured = synchronized(events) { events.toList() }
        assertEquals(listOf(HOME_PATH), captured.map { it[SCREEN_CLASS_KEY] })
    }

    /** One exact payload sequence covers deep-link startup, swipe, panel open/close and navigation Back. */
    @Test
    fun readerJourneyEmitsCanonicalScreenSequenceOnce() {
        harness.launchReader(ADAPTIVE_TEST_PEREK_ID)
        awaitScreenClassCount(PEREK_11_PATH, 1)
        swipeToNextPerek()
        awaitScreenClassCount(PEREK_12_PATH, 1)
        harness.clickResource(ID_ARTICLES_BUTTON)
        assertTrue(
            "reader articles did not open",
            harness.waitForResource(ID_READER_ARTICLES_VIEW, ADAPTIVE_CONTENT_TIMEOUT_MS),
        )
        awaitScreenClassCount(READER_ARTICLES_CLASS, 1)
        assertTrue("Back was not delivered", device.pressBack())
        assertTrue(
            "reader articles did not close",
            harness.waitUntilGone(ID_READER_ARTICLES_VIEW, ADAPTIVE_CONTENT_TIMEOUT_MS),
        )
        awaitScreenClassCount(PEREK_12_PATH, 2)
        assertTrue("second Back was not delivered", device.pressBack())
        assertTrue("home did not open", harness.waitForResource(ID_HOME_SCROLL, ADAPTIVE_CONTENT_TIMEOUT_MS))
        awaitScreenClassCount(HOME_PATH, 1)
        instrumentation.waitForIdleSync()

        val captured = synchronized(events) { events.toList() }
        assertEquals(
            listOf(PEREK_11_PATH, PEREK_12_PATH, READER_ARTICLES_CLASS, PEREK_12_PATH, HOME_PATH),
            captured.map { it[SCREEN_CLASS_KEY] },
        )
        assertEquals(
            listOf(PEREK_PAGE_TYPE, PEREK_PAGE_TYPE, READER_ARTICLES_CLASS, PEREK_PAGE_TYPE, HOME_PAGE_TYPE),
            captured.map { it[SCREEN_TYPE_KEY] },
        )
        assertEquals(listOf(11, 12), captured.take(2).map { it[PEREK_ID_KEY] })
        assertEquals(PEREK_11_SOURCE, captured[0][SCREEN_NAME_KEY])
        assertEquals(PEREK_12_SOURCE, captured[1][SCREEN_NAME_KEY])
        assertEquals(
            PEREK_SCOPE,
            captured[2][LIST_SCOPE_KEY],
        )
        assertEquals(12, captured[2][PEREK_ID_KEY])
    }

    private fun swipeToNextPerek() {
        val bounds = harness.requireBounds("PasukimCollection", ADAPTIVE_CONTENT_TIMEOUT_MS)
        val margin = bounds.width() / SWIPE_MARGIN_DIVISOR
        val y = bounds.centerY()
        assertTrue(
            "forward reader swipe was not injected",
            device.swipe(bounds.right - margin, y, bounds.left + margin, y, SWIPE_STEPS),
        )
    }

    private fun awaitScreenClassCount(screenClass: String, count: Int) {
        val deadline = SystemClock.uptimeMillis() + ADAPTIVE_CONTENT_TIMEOUT_MS
        while (SystemClock.uptimeMillis() < deadline) {
            val matches = synchronized(events) { events.count { it[SCREEN_CLASS_KEY] == screenClass } }
            if (matches >= count) return
            SystemClock.sleep(POLL_MS)
        }
        val captured = synchronized(events) { events.toList() }
        error("Timed out waiting for $count logical screen events at $screenClass; captured=$captured")
    }

    private companion object {
        const val PEREK_11_PATH = "/929/11"
        const val PEREK_12_PATH = "/929/12"
        const val HOME_PATH = "/"
        const val READER_ARTICLES_CLASS = "ReaderArticles"
        const val PEREK_PAGE_TYPE = "PerekPage"
        const val HOME_PAGE_TYPE = "HomePage"
        const val PEREK_11_SOURCE = "בראשית יא"
        const val PEREK_12_SOURCE = "בראשית יב"
        const val SCREEN_CLASS_KEY = "screen_class"
        const val SCREEN_TYPE_KEY = "screen_type"
        const val SCREEN_NAME_KEY = "screen_name"
        const val PEREK_ID_KEY = "perek_id"
        const val LIST_SCOPE_KEY = "list_scope"
        const val PEREK_SCOPE = "perek"
        const val SWIPE_MARGIN_DIVISOR = 8
        const val SWIPE_STEPS = 24
        const val POLL_MS = 50L
    }
}
