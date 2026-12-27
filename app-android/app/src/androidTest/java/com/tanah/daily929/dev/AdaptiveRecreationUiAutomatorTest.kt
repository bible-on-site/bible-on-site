package com.tanah.daily929.dev

import android.graphics.Rect
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Until
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Verifies API 35 activity-recreation restoration and spread-companion continuity:
 * selected pesukim, docked perushim reading/toggle and scroll position, docked article
 * open/scroll state, and hidden commentary scroll survival while articles are docked
 * (AR-L1, AR-S5, AR-S6).
 */
@RunWith(AndroidJUnit4::class)
class AdaptiveRecreationUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val harness = AdaptiveDeviceHarness(instrumentation)
    private val device = harness.device

    /** Ensures the product-shell lane is active before each test. */
    @Before
    fun setUp() {
        harness.assumeProductShellLane()
    }

    /** Docked perushim reading, selector toggle, commentary scroll, and pasuk selection survive recreation. */
    @Test
    fun spreadCompanionPerushimReadingToggleAndScrollSurviveRecreation() {
        harness.launchReader()
        assumeTrue(
            "Spread companion recreation test requires a wide spread viewport",
            harness.waitForResource(ID_COMPANION_PANE, ADAPTIVE_INTERACTION_TIMEOUT_MS),
        )
        assertSpreadRtlOrder()
        harness.ensureDockedPerushimReadingReady()

        harness.clickResource(ID_COMPANION_TOGGLE)
        assertTrue(
            "companion toggle did not switch to the perushim selector",
            harness.waitForResource(ID_PERUSH_NAME_SEARCH, ADAPTIVE_INTERACTION_TIMEOUT_MS),
        )
        harness.clickResource(ID_COMPANION_TOGGLE)
        assertTrue(
            "companion toggle did not return to docked commentary reading",
            harness.waitForResource(ID_COMPANION_READING, ADAPTIVE_CONTENT_TIMEOUT_MS),
        )

        val scrolledPasuk = harness.scrollUntilFirstItemLeaves(
            containerId = ID_COMPANION_READING,
            firstItemText = FIRST_PASUK_HEADING,
            textPrefix = PASUK_HEADING_PREFIX,
        )
        checkNotNull(device.findObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_PASUK_TEXT))).longClick()
        assertTrue("selection bar did not open", harness.waitForResource(ID_SELECTION_BAR))

        val original = checkNotNull(instrumentation.resumedActivity()) { "reader activity did not resume" }
        val recreated = checkNotNull(instrumentation.recreateAndAwaitResumed(original, ADAPTIVE_STARTUP_TIMEOUT_MS)) {
            "reader activity did not resume after recreation"
        }
        assertNotSame("recreation reused the destroyed activity instance", original, recreated)
        assertTrue(
            "logical pasuk selection did not survive recreation",
            device.wait(
                Until.hasObject(
                    By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_SELECTION_COUNT).text(ADAPTIVE_SELECTION_ONE_PASUK),
                ),
                ADAPTIVE_CONTENT_TIMEOUT_MS,
            ) == true,
        )
        val readingBounds = harness.requireBounds(ID_COMPANION_READING, ADAPTIVE_CONTENT_TIMEOUT_MS)
        val restoredHeadings = harness.visibleTextsInBounds(readingBounds, PASUK_HEADING_PREFIX)
        assertFalse(
            "docked commentary jumped back to the top after recreation: $restoredHeadings",
            FIRST_PASUK_HEADING in restoredHeadings,
        )
        assertTrue(
            "docked commentary lost its scrolled pasuk ($scrolledPasuk); visible=$restoredHeadings",
            restoredHeadings.isNotEmpty(),
        )
    }

    /** Docked article scroll and hidden commentary position both survive activity recreation. */
    @Test
    fun dockedArticlesScrollAndHiddenCommentaryPositionSurviveRecreation() {
        harness.context.withSeededStarterArticles(perekId = ARTICLES_TEST_PEREK_ID) { _, _ ->
            harness.launchReader(perekId = ARTICLES_TEST_PEREK_ID)
            assumeTrue(
                "Docked articles recreation test requires a wide spread viewport",
                harness.waitForResource(ID_COMPANION_PANE, ADAPTIVE_INTERACTION_TIMEOUT_MS),
            )
            harness.ensureDockedPerushimReadingReady(perekId = ARTICLES_TEST_PEREK_ID)

            val savedCommentaryHeading = harness.scrollUntilFirstItemLeaves(
                containerId = ID_COMPANION_READING,
                firstItemText = FIRST_PASUK_HEADING,
                textPrefix = PASUK_HEADING_PREFIX,
            )
            harness.clickResource(ID_ARTICLES_BUTTON)
            val articlesBounds = harness.requireBounds(ID_READER_ARTICLES_VIEW, ADAPTIVE_CONTENT_TIMEOUT_MS)
            val companionBounds = harness.requireBounds(ID_COMPANION_PANE, ADAPTIVE_CONTENT_TIMEOUT_MS)
            val readerBounds = harness.requireBounds(ID_READER_SURFACE, ADAPTIVE_CONTENT_TIMEOUT_MS)
            assertTrue(
                "docked articles did not render inside the companion lane: " +
                    "articles=$articlesBounds companion=$companionBounds",
                Rect.intersects(companionBounds, articlesBounds) && articlesBounds.right <= readerBounds.left,
            )
            assertTrue("scripture disappeared behind docked articles", harness.waitForResource(ID_PASUK_TEXT))

            val (firstArticlePreview, scrolledArticle) = harness.scrollContainerUntilFirstTextLeaves(
                containerId = ID_ARTICLES_COLLECTION,
            )

            val original = checkNotNull(instrumentation.resumedActivity()) { "reader activity did not resume" }
            val recreated = checkNotNull(
                instrumentation.recreateAndAwaitResumed(original, ADAPTIVE_STARTUP_TIMEOUT_MS),
            ) {
                "reader activity did not resume after recreation"
            }
            assertNotSame("recreation reused the destroyed activity instance", original, recreated)

            val restoredArticlesBounds = harness.requireBounds(ID_ARTICLES_COLLECTION, ADAPTIVE_CONTENT_TIMEOUT_MS)
            val restoredArticles = harness.visibleContainerTexts(ID_ARTICLES_COLLECTION, restoredArticlesBounds)
            assertFalse(
                "docked articles jumped back to the top after recreation: $restoredArticles",
                firstArticlePreview in restoredArticles,
            )
            assertTrue(
                "docked articles lost scroll position ($scrolledArticle); visible=$restoredArticles",
                restoredArticles.isNotEmpty(),
            )

            checkNotNull(device.findObject(By.text(READING_TAB_LABEL))) {
                "reading tab ($READING_TAB_LABEL) did not appear"
            }.click()
            val restoredReadingBounds = harness.requireBounds(ID_COMPANION_READING, ADAPTIVE_CONTENT_TIMEOUT_MS)
            val restoredCommentary = harness.visibleTextsInBounds(restoredReadingBounds, PASUK_HEADING_PREFIX)
            assertFalse(
                "hidden commentary position reset while articles were docked: $restoredCommentary",
                FIRST_PASUK_HEADING in restoredCommentary,
            )
            assertTrue(
                "hidden commentary did not restore ($savedCommentaryHeading); visible=$restoredCommentary",
                restoredCommentary.isNotEmpty(),
            )
        }
    }

    private fun assertSpreadRtlOrder() {
        val companion = harness.requireBounds(ID_COMPANION_PANE, ADAPTIVE_CONTENT_TIMEOUT_MS)
        val reader = harness.requireBounds(ID_READER_SURFACE, ADAPTIVE_CONTENT_TIMEOUT_MS)
        assertTrue(
            "RTL spread must place companion left of scripture: companion=$companion reader=$reader",
            companion.right <= reader.left,
        )
    }

    private companion object {
        private const val ARTICLES_TEST_PEREK_ID = 1
        private const val READING_TAB_LABEL = "הפרק ומפרשיו"
        private const val PASUK_HEADING_PREFIX = "פסוק "
        private const val FIRST_PASUK_HEADING = "פסוק א"
    }
}
