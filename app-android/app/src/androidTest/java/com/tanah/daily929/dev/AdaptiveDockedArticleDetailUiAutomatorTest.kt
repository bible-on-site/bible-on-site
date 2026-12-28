package com.tanah.daily929.dev

import android.graphics.Rect
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Until
import kotlin.math.roundToInt
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/** Verifies reader-hosted article detail in the adaptive companion lane. */
@RunWith(AndroidJUnit4::class)
class AdaptiveDockedArticleDetailUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val harness = AdaptiveDeviceHarness(instrumentation)
    private val device = harness.device

    /** Ensures tests run only against the native product-shell lane. */
    @Before
    fun setUp() {
        harness.assumeProductShellLane()
    }

    /** A docked row opens detail in the left companion lane while scripture remains visible on the right. */
    @Test
    fun dockedArticleDetailOpensInsideCompanionLaneAndBackReturnsToList() {
        device.withoutStarterRefresh {
            harness.context.withSeededStarterArticles(withDetail = true) { firstTitle, _ ->
                openDockedDetail(firstTitle)
                assertDockedDetailGeometry()

                device.pressBack()
                assertTrue(
                    "detail did not return to the docked article list",
                    harness.waitForResource(ID_ARTICLES_COLLECTION, ADAPTIVE_CONTENT_TIMEOUT_MS),
                )
                assertTrue("article detail stayed visible after Back", harness.waitUntilGone(ID_ARTICLE_DETAIL))
                assertTrue(
                    "the originating article row did not return",
                    device.wait(Until.hasObject(By.text(firstTitle)), ADAPTIVE_CONTENT_TIMEOUT_MS) == true,
                )
                assertTrue("scripture disappeared while returning to articles", harness.waitForResource(ID_PASUK_TEXT))
            }
        }
    }

    /** A completed turn closes the source unit's detail instead of showing stale source-unit content. */
    @Test
    fun readerHostedArticleDetailClosesAfterCompletedPerekTurn() {
        device.withoutStarterRefresh {
            harness.context.withSeededStarterArticles(withDetail = true) { firstTitle, _ ->
                openDockedDetail(firstTitle)
                assertDockedDetailGeometry()

                swipeForwardOnePerek()

                assertTrue(
                    "the completed turn did not reach the next perek",
                    device.wait(
                        Until.hasObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_PEREK_SOURCE).text(NEXT_PEREK_SOURCE)),
                        ADAPTIVE_CONTENT_TIMEOUT_MS,
                    ) == true,
                )
                assertTrue(
                    "stale source-unit detail survived the completed turn",
                    harness.waitUntilGone(ID_ARTICLE_DETAIL, ADAPTIVE_CONTENT_TIMEOUT_MS),
                )
                assertTrue(
                    "stale source-unit article title survived the completed turn",
                    device.wait(Until.gone(By.text(firstTitle)), ADAPTIVE_CONTENT_TIMEOUT_MS) == true,
                )
                assertTrue("scripture disappeared after the turn", harness.waitForResource(ID_PASUK_TEXT))
            }
        }
    }

    /** Detail choice and body scroll survive live compact/wide restoration and activity recreation. */
    @Test
    fun dockedArticleDetailAndScrollSurviveResizeAndRecreation() {
        device.withoutStarterRefresh {
            harness.context.withSeededStarterArticles(withDetail = true) { firstTitle, _ ->
                openDockedDetail(firstTitle)
                val originalActivity = checkNotNull(instrumentation.resumedActivity())
                val (scrolledOffText, _) = harness.scrollContainerUntilFirstTextLeaves(ID_ARTICLE_DETAIL)
                assertDetailScrolled(scrolledOffText)

                val compactWidthPx = compactWidthPx()
                device.withDisplaySize(compactWidthPx, device.displayHeight) {
                    assertTrue(
                        "companion pane stayed visible in compact width",
                        harness.waitUntilGone(ID_COMPANION_PANE, ADAPTIVE_CONTENT_TIMEOUT_MS),
                    )
                    assertTrue(
                        "article detail disappeared in compact fallback",
                        harness.waitForResource(ID_ARTICLE_DETAIL, ADAPTIVE_CONTENT_TIMEOUT_MS),
                    )
                    assertSame(
                        "compact resize recreated the reader activity",
                        originalActivity,
                        instrumentation.resumedActivity(),
                    )
                    assertDetailScrolled(scrolledOffText)
                }

                assertTrue(
                    "detail did not re-dock after widening",
                    harness.waitForResource(ID_COMPANION_PANE, ADAPTIVE_CONTENT_TIMEOUT_MS),
                )
                assertDockedDetailGeometry()
                assertDetailScrolled(scrolledOffText)

                val recreated = instrumentation.recreateAndAwaitResumed(originalActivity, ADAPTIVE_CONTENT_TIMEOUT_MS)
                assertNotNull("activity recreation did not resume a replacement", recreated)
                assertTrue(
                    "article detail did not survive activity recreation",
                    harness.waitForResource(ID_ARTICLE_DETAIL, ADAPTIVE_CONTENT_TIMEOUT_MS),
                )
                assertDockedDetailGeometry()
                assertDetailScrolled(scrolledOffText)
                assertTrue("scripture disappeared after recreation", harness.waitForResource(ID_PASUK_TEXT))
            }
        }
    }

    private fun openDockedDetail(firstTitle: String) {
        harness.launchReader()
        assumeTrue(
            "Docked article detail requires a wide companion lane",
            harness.waitForResource(ID_COMPANION_PANE, ADAPTIVE_INTERACTION_TIMEOUT_MS),
        )
        harness.clickResource(ID_ARTICLES_BUTTON)
        assertTrue(
            "docked articles did not open",
            harness.waitForResource(ID_ARTICLES_COLLECTION, ADAPTIVE_CONTENT_TIMEOUT_MS),
        )
        val row = device.wait(Until.findObject(By.text(firstTitle)), ADAPTIVE_CONTENT_TIMEOUT_MS)
        assertNotNull("seeded article row did not render: $firstTitle", row)
        row.click()
        assertTrue(
            "article detail did not open",
            harness.waitForResource(ID_ARTICLE_DETAIL, ADAPTIVE_CONTENT_TIMEOUT_MS),
        )
    }

    private fun assertDockedDetailGeometry() {
        val companion = harness.requireBounds(ID_COMPANION_PANE, ADAPTIVE_CONTENT_TIMEOUT_MS)
        val reader = harness.requireBounds(ID_READER_SURFACE, ADAPTIVE_CONTENT_TIMEOUT_MS)
        val detail = harness.requireBounds(ID_ARTICLE_DETAIL, ADAPTIVE_CONTENT_TIMEOUT_MS)
        assertTrue(
            "RTL spread must place companion left of scripture: companion=$companion reader=$reader",
            companion.right <= reader.left,
        )
        assertTrue(
            "article detail escaped the companion horizontally: detail=$detail companion=$companion",
            detail.left >= companion.left - LANE_TOLERANCE_PX && detail.right <= companion.right + LANE_TOLERANCE_PX,
        )
        assertTrue(
            "article detail escaped the companion vertically: detail=$detail companion=$companion",
            detail.top >= companion.top - LANE_TOLERANCE_PX && detail.bottom <= companion.bottom + LANE_TOLERANCE_PX,
        )
        assertFalse(
            "article detail overlapped scripture: detail=$detail reader=$reader",
            Rect.intersects(detail, reader),
        )
        assertTrue("scripture did not remain visible beside detail", harness.waitForResource(ID_PASUK_TEXT))
    }

    private fun assertDetailScrolled(scrolledOffText: String) {
        val visible = harness.visibleContainerTexts(
            ID_ARTICLE_DETAIL,
            harness.requireBounds(ID_ARTICLE_DETAIL, ADAPTIVE_CONTENT_TIMEOUT_MS),
        )
        assertFalse("article detail scroll position reset: $visible", scrolledOffText in visible)
    }

    private fun swipeForwardOnePerek() {
        val bounds = harness.requireBounds("PasukimCollection", ADAPTIVE_CONTENT_TIMEOUT_MS)
        val margin = bounds.width() / 8
        val y = bounds.centerY()
        assertTrue(
            "forward perek swipe injection failed",
            device.swipe(bounds.right - margin, y, bounds.left + margin, y, DRAG_STEPS),
        )
    }

    private fun compactWidthPx(): Int {
        val density = harness.context.resources.displayMetrics.density
        return (COMPACT_WIDTH_DP * density).roundToInt()
    }

    private companion object {
        private const val NEXT_PEREK_SOURCE = "בראשית יב"
        private const val COMPACT_WIDTH_DP = 400f
        private const val DRAG_STEPS = 12
        private const val LANE_TOLERANCE_PX = 4
    }
}
