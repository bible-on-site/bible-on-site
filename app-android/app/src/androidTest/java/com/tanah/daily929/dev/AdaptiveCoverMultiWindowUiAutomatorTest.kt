package com.tanah.daily929.dev

import android.app.Activity
import android.graphics.Rect
import android.os.SystemClock
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Until
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Verifies the exact form factors left uncovered by pose/size simulations: the foldable
 * cover display and a literal split-screen task resize (AR-L1, AR-L2, AR-L5, AR-S5, AC-3, AC-4).
 */
@RunWith(AndroidJUnit4::class)
class AdaptiveCoverMultiWindowUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val harness = AdaptiveDeviceHarness(instrumentation)
    private val device = harness.device

    /** Ensures the product-shell lane is active before each test. */
    @Before
    fun setUp() {
        harness.assumeProductShellLane()
    }

    /** Closing onto the cover display compacts the live reader; unfolding restores the same spread interaction. */
    @Test
    fun coverDisplayCompactsLiveReaderAndUnfoldRestoresSpreadWithoutLosingSelection() {
        val states = device.parseDeviceStateIds()
        val closed = states.closed
        assumeTrue("Device exposes a CLOSED cover-display state", closed != null && states.opened != null)

        harness.context.withSeededStarterArticles(perekId = ARTICLES_TEST_PEREK_ID) { _, _ ->
            harness.launchReader(perekId = ARTICLES_TEST_PEREK_ID)
            assumeTrue(
                "Cover-display test requires a wide spread viewport before closing",
                harness.waitForResource(ID_COMPANION_PANE, ADAPTIVE_INTERACTION_TIMEOUT_MS),
            )
            val firstArticlePreview = selectPasukDockAndScrollArticles()
            val originalActivity = checkNotNull(instrumentation.resumedActivity())
            val openedWidthPx = device.displayWidth
            val openedHeightPx = device.displayHeight

            device.withDeviceState(checkNotNull(closed)) {
                assertTrue(
                    "companion pane stayed visible on the cover display",
                    harness.waitUntilGone(ID_COMPANION_PANE, ADAPTIVE_CONTENT_TIMEOUT_MS),
                )
                assertTrue(
                    "cover display did not present a physically narrower panel: " +
                        "opened=${openedWidthPx}x$openedHeightPx closed=${device.displayWidth}x${device.displayHeight}",
                    minOf(device.displayWidth, device.displayHeight) < minOf(openedWidthPx, openedHeightPx),
                )
                assertTrue(
                    "navigation rail stayed visible on the cover display",
                    harness.waitUntilGone(ID_ADAPTIVE_RAIL, ADAPTIVE_CONTENT_TIMEOUT_MS),
                )
                assertTrue(
                    "compact perushim entry point disappeared on the cover display",
                    harness.waitForResource(ID_PERUSHIM_CHEVRON, ADAPTIVE_CONTENT_TIMEOUT_MS),
                )
                assertTrue(
                    "compact path to articles disappeared on the cover display",
                    harness.waitForResource(ID_READER_ARTICLES_VIEW, ADAPTIVE_CONTENT_TIMEOUT_MS),
                )
                assertReaderActivityPreserved("cover-display transition", originalActivity)
                assertSelectionSurvives("cover-display transition")
            }

            assertTrue(
                "wide companion pane did not restore after unfolding",
                harness.waitForResource(ID_COMPANION_PANE, ADAPTIVE_CONTENT_TIMEOUT_MS),
            )
            assertReaderActivityPreserved("unfolding", originalActivity)
            assertRestoredArticlesAndSelection("cover/unfold round trip", firstArticlePreview)
        }
    }

    /** Moving the split-screen divider across the spread threshold preserves the same reader and interaction. */
    @Test
    fun literalSplitScreenResizeMovesBetweenSpreadAndCompactWithoutRecreatingReader() {
        device.wakeUp()
        device.executeShellCommand("am start -n com.android.settings/.Settings")
        harness.context.withSeededStarterArticles(perekId = ARTICLES_TEST_PEREK_ID) { _, _ ->
            harness.launchReader(perekId = ARTICLES_TEST_PEREK_ID)
            assumeTrue(
                "Split-screen resize test requires a wide spread viewport before splitting",
                harness.waitForResource(ID_COMPANION_PANE, ADAPTIVE_INTERACTION_TIMEOUT_MS),
            )
            val firstArticlePreview = selectPasukDockAndScrollArticles()
            val originalActivity = checkNotNull(instrumentation.resumedActivity())
            var splitTaskId: Int? = null
            try {
                val taskId = targetTaskId()
                splitTaskId = taskId
                device.executeShellCommand(
                    "dumpsys activity service SystemUIService WMShell splitscreen moveToSideStage $taskId 1",
                )
                assertTrue(
                    "reader task did not enter literal split-screen multi-window mode",
                    waitForMultiWindowMode(taskId, expected = true),
                )
                assertReaderActivityPreserved("entering split screen", originalActivity)

                val displayWidth = device.displayWidth
                val displayHeight = device.displayHeight
                val wideLeft = displayWidth * SPLIT_WIDE_LEFT_PERCENT / 100
                val narrowLeft = displayWidth * SPLIT_NARROW_LEFT_PERCENT / 100
                resizeTask(taskId, wideLeft, displayWidth, displayHeight)
                assertTrue(
                    "wide split-screen window did not restore the companion spread",
                    harness.waitForResource(ID_COMPANION_PANE, ADAPTIVE_CONTENT_TIMEOUT_MS),
                )
                assertReaderActivityPreserved("wide split-screen resize", originalActivity)
                assertRestoredArticlesAndSelection("wide split-screen resize", firstArticlePreview)

                resizeTask(taskId, narrowLeft, displayWidth, displayHeight)
                assertTrue(
                    "companion pane stayed visible after the narrow split-screen resize",
                    harness.waitUntilGone(ID_COMPANION_PANE, ADAPTIVE_CONTENT_TIMEOUT_MS),
                )
                assertTrue(
                    "compact perushim entry point disappeared after the narrow split-screen resize",
                    harness.waitForResource(ID_PERUSHIM_CHEVRON, ADAPTIVE_CONTENT_TIMEOUT_MS),
                )
                assertTrue(
                    "compact path to articles disappeared after the narrow split-screen resize",
                    harness.waitForResource(ID_READER_ARTICLES_VIEW, ADAPTIVE_CONTENT_TIMEOUT_MS),
                )
                assertReaderActivityPreserved("narrow split-screen resize", originalActivity)
                assertSelectionSurvives("narrow split-screen resize")
            } finally {
                splitTaskId?.let { taskId ->
                    device.executeShellCommand(
                        "dumpsys activity service SystemUIService WMShell splitscreen exitSplitScreen $taskId",
                    )
                }
                device.executeShellCommand("am force-stop com.android.settings")
            }
        }
    }

    private fun assertReaderActivityPreserved(label: String, originalActivity: Activity) {
        assertSame(
            "$label recreated the reader activity",
            originalActivity,
            instrumentation.resumedActivity(),
        )
    }

    /** Selects a pasuk, docks the seeded article list in the companion and scrolls it off its first preview. */
    private fun selectPasukDockAndScrollArticles(): String {
        checkNotNull(device.findObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_PASUK_TEXT))).longClick()
        assertTrue("selection bar did not open", harness.waitForResource(ID_SELECTION_BAR))
        harness.clickResource(ID_ARTICLES_BUTTON)
        assertTrue(
            "docked articles did not open",
            harness.waitForResource(ID_ARTICLES_COLLECTION, ADAPTIVE_CONTENT_TIMEOUT_MS),
        )
        val (firstArticlePreview, _) = harness.scrollContainerUntilFirstTextLeaves(ID_ARTICLES_COLLECTION)
        return firstArticlePreview
    }

    /** Verifies docked companion articles, their scroll position and the pasuk selection after [label]. */
    private fun assertRestoredArticlesAndSelection(label: String, firstArticlePreview: String) {
        val companionBounds = harness.requireBounds(ID_COMPANION_PANE, ADAPTIVE_CONTENT_TIMEOUT_MS)
        val articlesBounds = harness.requireBounds(ID_READER_ARTICLES_VIEW, ADAPTIVE_CONTENT_TIMEOUT_MS)
        assertTrue(
            "articles did not re-dock in the companion pane after the $label",
            Rect.intersects(companionBounds, articlesBounds),
        )
        assertSelectionSurvives(label)
        val restoredArticles = harness.visibleContainerTexts(
            ID_ARTICLES_COLLECTION,
            harness.requireBounds(ID_ARTICLES_COLLECTION, ADAPTIVE_CONTENT_TIMEOUT_MS),
        )
        assertFalse(
            "articles scroll reset during the $label: $restoredArticles",
            firstArticlePreview in restoredArticles,
        )
    }

    private fun assertSelectionSurvives(label: String) {
        assertTrue(
            "pasuk selection did not survive the $label",
            device.wait(
                Until.hasObject(
                    By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_SELECTION_COUNT).text(ADAPTIVE_SELECTION_ONE_PASUK),
                ),
                ADAPTIVE_CONTENT_TIMEOUT_MS,
            ) == true,
        )
    }

    /** Returns the live standard task id for the target package from the activity dump. */
    private fun targetTaskId(): Int {
        val dump = device.executeShellCommand("dumpsys activity activities")
        val pattern = Regex(
            """\* Task\{[0-9a-f]+ #(\d+) type=standard A=\d+:""" +
                Regex.escape(harness.targetPackage) +
                """(?:\s|\})""",
        )
        return checkNotNull(pattern.find(dump)?.groupValues?.get(1)?.toIntOrNull()) {
            "target reader task not found in activity dump"
        }
    }

    /** Waits for the platform to report the target task's real multi-window state. */
    private fun waitForMultiWindowMode(taskId: Int, expected: Boolean): Boolean {
        repeat(MULTIWINDOW_POLL_COUNT) {
            val dump = device.executeShellCommand("dumpsys activity activities")
            val marker = Regex("""(?m)^\s*\* Task\{[0-9a-f]+ #$taskId\s""").find(dump)?.range?.first
            val inMultiWindow = marker != null && dump
                .substring(marker, minOf(marker + TASK_DUMP_SECTION_CHARS, dump.length))
                .contains("mLastReportedMultiWindowMode=true")
            if (inMultiWindow == expected) return true
            SystemClock.sleep(MULTIWINDOW_POLL_MS)
        }
        return false
    }

    /** Applies the same bounds a split-screen divider drag produces, without depending on SystemUI hit geometry. */
    private fun resizeTask(taskId: Int, left: Int, right: Int, bottom: Int) {
        device.executeShellCommand("am task resize $taskId $left 0 $right $bottom")
    }

    private companion object {
        private const val ARTICLES_TEST_PEREK_ID = 1
        private const val SPLIT_WIDE_LEFT_PERCENT = 24
        private const val SPLIT_NARROW_LEFT_PERCENT = 67
        private const val MULTIWINDOW_POLL_COUNT = 50
        private const val MULTIWINDOW_POLL_MS = 100L
        private const val TASK_DUMP_SECTION_CHARS = 6_000
    }
}
