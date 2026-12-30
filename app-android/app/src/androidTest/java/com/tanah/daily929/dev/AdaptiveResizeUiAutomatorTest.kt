package com.tanah.daily929.dev

import android.graphics.Rect
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Until
import kotlin.math.roundToInt
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Verifies live window resize between wide RTL spread and compact single-pane fallback
 * without recreating the reader activity (AR-L1, AR-L2, AR-L3, AR-L5, AR-S5).
 */
@RunWith(AndroidJUnit4::class)
class AdaptiveResizeUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val harness = AdaptiveDeviceHarness(instrumentation)
    private val device = harness.device

    /** Ensures the product-shell lane is active before each test. */
    @Before
    fun setUp() {
        harness.assumeProductShellLane()
    }

    /** Resizing wide -> compact -> wide keeps the same Activity, docked articles, and pasuk selection. */
    @Test
    fun liveResizeCompactFallbackAndWideSpreadRestorePreservesArticlesAndSelection() {
        harness.context.withSeededStarterArticles(perekId = ARTICLES_TEST_PEREK_ID) { _, _ ->
            harness.launchReader(perekId = ARTICLES_TEST_PEREK_ID)
            assumeTrue(
                "Live resize test requires a wide spread viewport",
                harness.waitForResource(ID_COMPANION_PANE, ADAPTIVE_INTERACTION_TIMEOUT_MS),
            )
            assertWideRtlGeometryWithRail()
            val originalActivity = checkNotNull(instrumentation.resumedActivity())

            checkNotNull(device.findObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_PASUK_TEXT))).longClick()
            assertTrue("selection bar did not open", harness.waitForResource(ID_SELECTION_BAR))
            harness.clickResource(ID_ARTICLES_BUTTON)
            assertTrue(
                "docked articles did not open",
                harness.waitForResource(ID_ARTICLES_COLLECTION, ADAPTIVE_CONTENT_TIMEOUT_MS),
            )
            val (firstArticlePreview, _) = harness.scrollContainerUntilFirstTextLeaves(ID_ARTICLES_COLLECTION)

            val compactWidthPx = compactWidthPx()
            val heightPx = device.displayHeight
            device.withDisplaySize(compactWidthPx, heightPx) {
                assertTrue(
                    "companion pane stayed visible in compact width",
                    harness.waitUntilGone(ID_COMPANION_PANE, ADAPTIVE_CONTENT_TIMEOUT_MS),
                )
                assertTrue("navigation rail stayed visible in compact width", harness.waitUntilGone(ID_ADAPTIVE_RAIL))
                assertTrue(
                    "compact path to articles disappeared",
                    harness.waitForResource(ID_READER_ARTICLES_VIEW, ADAPTIVE_CONTENT_TIMEOUT_MS),
                )
                assertSame(
                    "compact resize recreated the reader activity",
                    originalActivity,
                    instrumentation.resumedActivity(),
                )
            }

            assertTrue(
                "wide companion pane did not restore after resize",
                harness.waitForResource(ID_COMPANION_PANE, ADAPTIVE_CONTENT_TIMEOUT_MS),
            )
            assertSame(
                "widening resize recreated the reader activity",
                originalActivity,
                instrumentation.resumedActivity(),
            )
            assertWideRtlGeometryWithRail()
            assertRestoredArticlesAndSelection(firstArticlePreview)
        }
    }

    private fun assertRestoredArticlesAndSelection(firstArticlePreview: String) {
        val companionBounds = harness.requireBounds(ID_COMPANION_PANE, ADAPTIVE_CONTENT_TIMEOUT_MS)
        val articlesBounds = harness.requireBounds(ID_READER_ARTICLES_VIEW, ADAPTIVE_CONTENT_TIMEOUT_MS)
        assertTrue("articles did not re-dock in companion pane", Rect.intersects(companionBounds, articlesBounds))
        assertTrue(
            "pasuk selection did not survive compact/wide resize",
            device.wait(
                Until.hasObject(
                    By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_SELECTION_COUNT).text(ADAPTIVE_SELECTION_ONE_PASUK),
                ),
                ADAPTIVE_CONTENT_TIMEOUT_MS,
            ) == true,
        )
        val restoredArticles = harness.visibleContainerTexts(
            ID_ARTICLES_COLLECTION,
            harness.requireBounds(ID_ARTICLES_COLLECTION, ADAPTIVE_CONTENT_TIMEOUT_MS),
        )
        assertFalse(
            "articles scroll reset during compact/wide resize: $restoredArticles",
            firstArticlePreview in restoredArticles,
        )
    }

    /** Resizing across the spread threshold preserves docked perushim reading and scroll without reloading. */
    @Test
    fun liveResizeAcrossSpreadThresholdPreservesDockedPerushimReading() {
        harness.launchReader()
        assumeTrue(
            "Live resize test requires a wide spread viewport",
            harness.waitForResource(ID_COMPANION_PANE, ADAPTIVE_INTERACTION_TIMEOUT_MS),
        )
        harness.ensureDockedPerushimReadingReady()
        val originalActivity = checkNotNull(instrumentation.resumedActivity())

        harness.scrollUntilFirstItemLeaves(ID_COMPANION_READING, FIRST_PASUK_HEADING, PASUK_HEADING_PREFIX)

        val compactWidthPx = compactWidthPx()
        val heightPx = device.displayHeight
        device.withDisplaySize(compactWidthPx, heightPx) {
            assertTrue(
                "companion pane stayed visible below spread width",
                harness.waitUntilGone(ID_COMPANION_PANE, ADAPTIVE_CONTENT_TIMEOUT_MS),
            )
            assertTrue(
                "compact perushim chevron is missing",
                harness.waitForResource(ID_PERUSHIM_CHEVRON, ADAPTIVE_CONTENT_TIMEOUT_MS),
            )
            assertSame(
                "compact resize recreated the reader activity",
                originalActivity,
                instrumentation.resumedActivity(),
            )
        }

        assertTrue(
            "companion reading did not restore on widen",
            harness.waitForResource(ID_COMPANION_READING, ADAPTIVE_CONTENT_TIMEOUT_MS),
        )
        assertSame("widening resize recreated the reader activity", originalActivity, instrumentation.resumedActivity())
        val restoredHeadings = harness.visibleTextsInBounds(
            harness.requireBounds(ID_COMPANION_READING, ADAPTIVE_CONTENT_TIMEOUT_MS),
            PASUK_HEADING_PREFIX,
        )
        assertFalse(
            "docked commentary scroll reset after compact/wide resize: $restoredHeadings",
            FIRST_PASUK_HEADING in restoredHeadings,
        )
    }

    private fun compactWidthPx(): Int {
        val density = harness.context.resources.displayMetrics.density
        return (COMPACT_WIDTH_DP * density).roundToInt()
    }

    private fun assertWideRtlGeometryWithRail() {
        val companion = harness.requireBounds(ID_COMPANION_PANE, ADAPTIVE_CONTENT_TIMEOUT_MS)
        val reader = harness.requireBounds(ID_READER_SURFACE, ADAPTIVE_CONTENT_TIMEOUT_MS)
        assertTrue(
            "RTL spread must place companion left of scripture: companion=$companion reader=$reader",
            companion.right <= reader.left,
        )
        if (device.hasObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_ADAPTIVE_RAIL))) {
            val rail = harness.requireBounds(ID_ADAPTIVE_RAIL)
            assertTrue(
                "persistent RTL rail must stay physically right of scripture: reader=$reader rail=$rail",
                reader.right <= rail.left,
            )
        }
    }

    private companion object {
        private const val ARTICLES_TEST_PEREK_ID = 1
        private const val COMPACT_WIDTH_DP = 400f
        private const val PASUK_HEADING_PREFIX = "פסוק "
        private const val FIRST_PASUK_HEADING = "פסוק א"
    }
}
