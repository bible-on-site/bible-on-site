package com.tanah.daily929.dev

import android.os.SystemClock
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import com.tanah.daily929.dev.reader.perushim.PerushimNotesService
import com.tanah.daily929.dev.reader.ui.PerekReaderSurface
import com.tanah.daily929.dev.reader.ui.perushim.PerushimSheetInteraction
import java.io.File
import java.util.concurrent.atomic.AtomicReference
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Device evidence for compact commentary chrome across live activity recreation. */
@RunWith(AndroidJUnit4::class)
class CompactPerushimRecreationUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val harness = AdaptiveDeviceHarness(instrumentation)
    private val device = harness.device

    /** The populated compact sheet restores its open state, query, scroll, and checked perushim atomically. */
    @Test
    fun compactPerushimSheetStateSurvivesActivityRecreation() {
        harness.assumeProductShellLane()
        harness.launchReader()
        assumeTrue(
            "compact perushim recreation evidence requires a one-pane viewport",
            !device.hasObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_COMPANION_PANE)),
        )
        ensurePerushimPack()
        PerushimAcceptanceFixtures.openPerushimSelector(harness)
        PerushimAcceptanceFixtures.expandCompactPerushimSheet(harness)

        val surface = checkNotNull(instrumentation.awaitReaderSurface(ADAPTIVE_CONTENT_TIMEOUT_MS))
        instrumentation.runOnMainSync {
            surface.perushimChrome.selector.updateQuery(SHEET_QUERY)
        }
        assertTrue(
            "the compact sheet search did not render after entering the query",
            harness.waitForResource(ID_PERUSH_NAME_SEARCH),
        )
        val checkedBefore = selectFirstVisiblePerush(surface)
        scrollPerushimRows()
        val before = interactionState(surface)
        assertTrue("the compact sheet was not logically open before recreation", before.open)
        assertEquals(SHEET_QUERY, before.query)
        val beforeScroll = sheetScrollValue(surface)
        assertEquals("the compact sheet scroll snapshot diverged before recreation", before.listScrollY, beforeScroll)
        assertTrue("the compact sheet rows did not scroll before recreation", beforeScroll > 0)

        recreate()

        assertTrue(
            "the populated compact perushim sheet did not survive recreation",
            harness.waitForResource(ID_PERUSHIM_VIEWPORT, ADAPTIVE_CONTENT_TIMEOUT_MS),
        )
        assertTrue(
            "the restored compact sheet search did not render",
            harness.waitForResource(ID_PERUSH_NAME_SEARCH, ADAPTIVE_CONTENT_TIMEOUT_MS),
        )
        val restoredSurface = checkNotNull(instrumentation.awaitReaderSurface(ADAPTIVE_CONTENT_TIMEOUT_MS))
        val restored = awaitInteraction(restoredSurface, before)
        assertEquals("compact sheet open state changed across recreation", before.open, restored.open)
        assertEquals("compact sheet query changed across recreation", before.query, restored.query)
        assertEquals(
            "compact sheet row scroll changed across recreation",
            beforeScroll,
            awaitSheetScroll(restoredSurface, beforeScroll),
        )
        assertEquals(
            "session checked perushim changed across recreation",
            checkedBefore,
            awaitCheckedPerushim(restoredSurface, checkedBefore),
        )
        val restoredInput = checkNotNull(
            device.findObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_PERUSH_NAME_SEARCH)),
        ) { "restored compact sheet search disappeared" }
        assertEquals("the restored visible search field lost the query", SHEET_QUERY, restoredInput.text)
    }

    /** Installs the bundled notes through the product flow only when this fresh lane lacks them. */
    private fun ensurePerushimPack() {
        val notesFile = File(harness.context.filesDir, PerushimNotesService.NOTES_DB_NAME)
        val removedMarker = File(harness.context.filesDir, PerushimNotesService.REMOVED_MARKER_NAME)
        if (!notesFile.isFile || removedMarker.isFile) {
            PerushimAcceptanceFixtures.installPerushimPackFromReader(harness)
            PerushimAcceptanceFixtures.returnToReader(harness)
        }
    }

    /** Checks one visible row when needed and returns the session selection after publication. */
    private fun selectFirstVisiblePerush(surface: PerekReaderSurface): List<Int> {
        assertTrue(
            "no perush checkbox rendered in the populated compact sheet",
            harness.waitForResource(ID_PERUSH_CHECKBOX, ADAPTIVE_CONTENT_TIMEOUT_MS),
        )
        val checkbox = checkNotNull(
            device.findObjects(By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_PERUSH_CHECKBOX)).firstOrNull(),
        ) { "no perush checkbox rendered" }
        if (!checkbox.isChecked) {
            checkbox.click()
        }
        return awaitCheckedPerushim(surface, expected = null)
    }

    /** Scrolls the populated rows by a small user drag whose clamped position is recorded before recreation. */
    private fun scrollPerushimRows() {
        val viewport = harness.requireBounds(ID_PERUSHIM_VIEWPORT, ADAPTIVE_CONTENT_TIMEOUT_MS)
        val startY = viewport.bottom - viewport.height() / 5
        val endY = viewport.centerY()
        assertTrue(
            "the compact sheet row drag was not accepted",
            device.swipe(viewport.centerX(), startY, viewport.centerX(), endY, SHEET_SCROLL_STEPS),
        )
        val surface = checkNotNull(instrumentation.awaitReaderSurface(ADAPTIVE_CONTENT_TIMEOUT_MS))
        val deadline = SystemClock.uptimeMillis() + STATE_TIMEOUT_MS
        var previous = -1
        var settledReads = 0
        while (settledReads < SETTLED_SCROLL_READS) {
            assertTrue("the compact sheet rows did not scroll and settle", SystemClock.uptimeMillis() < deadline)
            val current = sheetScrollValue(surface)
            if (current > 0 && current == previous) {
                settledReads++
            } else {
                settledReads = 0
            }
            previous = current
            SystemClock.sleep(STATE_POLL_MS)
        }
    }

    /** Reads the controller-owned triple on the UI thread rather than inferring it from pixels. */
    private fun interactionState(surface: PerekReaderSurface): PerushimSheetInteraction {
        val state = AtomicReference<PerushimSheetInteraction>()
        instrumentation.runOnMainSync {
            state.set(surface.perushimChrome.sheetInteractionState())
        }
        return checkNotNull(state.get())
    }

    /** Restoration waits for the first composed rows before applying scroll; poll that state transition. */
    private fun awaitInteraction(
        surface: PerekReaderSurface,
        expected: PerushimSheetInteraction,
    ): PerushimSheetInteraction {
        val deadline = SystemClock.uptimeMillis() + STATE_TIMEOUT_MS
        var latest = interactionState(surface)
        while (latest != expected) {
            assertTrue(
                "compact sheet state did not restore: expected=$expected actual=$latest",
                SystemClock.uptimeMillis() < deadline,
            )
            SystemClock.sleep(STATE_POLL_MS)
            latest = interactionState(surface)
        }
        return latest
    }

    /** Reads the composed row-scroll position, excluding any not-yet-applied restoration marker. */
    private fun sheetScrollValue(surface: PerekReaderSurface): Int {
        val scroll = AtomicReference<Int>()
        instrumentation.runOnMainSync {
            scroll.set(surface.perushimChrome.sheetScrollState.value)
        }
        return checkNotNull(scroll.get())
    }

    /** The Compose restoration effect applies scroll only after the first row frame; wait for that state. */
    private fun awaitSheetScroll(surface: PerekReaderSurface, expected: Int): Int {
        val deadline = SystemClock.uptimeMillis() + STATE_TIMEOUT_MS
        var latest = sheetScrollValue(surface)
        while (latest != expected) {
            assertTrue(
                "compact sheet composed scroll did not restore: expected=$expected actual=$latest",
                SystemClock.uptimeMillis() < deadline,
            )
            SystemClock.sleep(STATE_POLL_MS)
            latest = sheetScrollValue(surface)
        }
        return latest
    }

    /** Waits for any selection when [expected] is null, otherwise for that exact session selection. */
    private fun awaitCheckedPerushim(surface: PerekReaderSurface, expected: List<Int>?): List<Int> {
        val deadline = SystemClock.uptimeMillis() + STATE_TIMEOUT_MS
        var latest = emptyList<Int>()
        var matches = false
        while (!matches) {
            val current = AtomicReference<List<Int>>()
            instrumentation.runOnMainSync {
                current.set(surface.perushimFeature.currentSnapshot.checkedPerushim)
            }
            latest = checkNotNull(current.get())
            matches = if (expected == null) latest.isNotEmpty() else latest == expected
            assertTrue(
                "checked perushim did not restore: expected=${expected ?: "any"} actual=$latest",
                SystemClock.uptimeMillis() < deadline,
            )
            if (!matches) {
                SystemClock.sleep(STATE_POLL_MS)
            }
        }
        return latest
    }

    private fun recreate() {
        val original = checkNotNull(instrumentation.resumedActivity())
        val recreated = checkNotNull(instrumentation.recreateAndAwaitResumed(original, ADAPTIVE_STARTUP_TIMEOUT_MS))
        assertNotSame(original, recreated)
    }

    private companion object {
        private const val ID_PERUSHIM_VIEWPORT = "PerushimContentViewport"
        private const val ID_PERUSH_NAME_SEARCH = "PerushNameSearch"
        private const val SHEET_QUERY = "ר"
        private const val SHEET_SCROLL_STEPS = 18
        private const val STATE_TIMEOUT_MS = 5_000L
        private const val STATE_POLL_MS = 50L
        private const val SETTLED_SCROLL_READS = 2
    }
}
