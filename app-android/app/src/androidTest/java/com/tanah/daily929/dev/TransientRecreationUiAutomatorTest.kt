package com.tanah.daily929.dev

import android.view.Choreographer
import android.view.KeyEvent
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Until
import com.tanah.daily929.dev.reader.ui.PerekReaderController
import com.tanah.daily929.dev.reader.ui.PerekReaderSurface
import com.tanah.daily929.dev.search.ui.SearchAutomation
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Exercises the real activity snapshot and the independently focused modal windows. */
@RunWith(AndroidJUnit4::class)
class TransientRecreationUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val harness = AdaptiveDeviceHarness(instrumentation)
    private val device = harness.device

    /** An open index picker remains foregrounded after recreation. */
    @Test
    fun openIndexPickerSurvivesActivityRecreationAndEscapeDismissesIt() {
        harness.assumeProductShellLane()
        harness.launchHome()
        harness.clickResource(ID_HOME_INDEX)
        assertTrue(harness.waitForResource(ID_PEREK_PICKER_CARD))
        recreate()
        assertTrue("open index picker did not survive recreation", harness.waitForResource(ID_PEREK_PICKER_CARD))
        assertTrue(device.pressKeyCode(KeyEvent.KEYCODE_ESCAPE))
        assertTrue("Escape did not dismiss the index picker", harness.waitUntilGone(ID_PEREK_PICKER_CARD))
        assertTrue(harness.waitForResource(ID_HOME_SCROLL))
    }

    /** A recreated exit prompt can be dismissed without leaving Home. */
    @Test
    fun exitPromptSurvivesActivityRecreationAndEscapeLeavesHomeOpen() {
        harness.assumeProductShellLane()
        harness.launchHome()
        // Home's accessibility tree can appear before the first rendered frame wires the
        // window's platform Back callback. Wait for frame delivery before injecting the key.
        val frameDelivered = CountDownLatch(1)
        instrumentation.runOnMainSync {
            Choreographer.getInstance().postFrameCallback { frameDelivered.countDown() }
        }
        assertTrue(
            "host did not deliver an initial rendered frame",
            frameDelivered.await(ADAPTIVE_CONTENT_TIMEOUT_MS, TimeUnit.MILLISECONDS),
        )
        // UiAutomator's return value is its fixed one-second accessibility-event wait,
        // not key delivery; the exit contract is the outcome assertion below.
        device.pressBack()
        assertTrue(harness.waitForResource(EXIT_PROMPT))
        recreate()
        assertTrue("exit prompt did not survive recreation", harness.waitForResource(EXIT_PROMPT))
        assertTrue(device.pressKeyCode(KeyEvent.KEYCODE_ESCAPE))
        assertTrue("Escape did not dismiss the exit prompt", harness.waitUntilGone(EXIT_PROMPT))
        assertTrue(harness.waitForResource(ID_HOME_SCROLL))
        device.pressBack()
        assertTrue("back did not reopen the exit prompt after Escape", harness.waitForResource(EXIT_PROMPT))
    }

    /** An open reader menu remains foregrounded after recreation. */
    @Test
    fun openReaderMenuSurvivesActivityRecreationAndEscapeDismissesIt() {
        harness.assumeProductShellLane()
        harness.launchReader()
        harness.clickResource(READER_MENU_BUTTON)
        assertTrue(harness.waitForResource(READER_MENU))
        recreate()
        assertTrue("open reader menu did not survive recreation", harness.waitForResource(READER_MENU))
        assertTrue(device.pressKeyCode(KeyEvent.KEYCODE_ESCAPE))
        assertTrue("Escape did not dismiss the restored reader menu", harness.waitUntilGone(READER_MENU))
        assertTrue(harness.waitForResource(ID_READER_SURFACE))
    }

    /** Reader search restores both its open panel and live query after recreation. */
    @Test
    fun openReaderSearchAndQuerySurviveActivityRecreation() {
        harness.assumeProductShellLane()
        harness.launchReader()
        harness.clickResource(READER_MENU_BUTTON)
        val searchAction = checkNotNull(
            device.wait(Until.findObject(By.text(READER_SEARCH_ACTION)), ADAPTIVE_INTERACTION_TIMEOUT_MS),
        ) { "reader menu search action did not open" }
        searchAction.click()
        assertTrue("reader search did not open", harness.waitForResource(SEARCH_PANEL))
        val input = checkNotNull(
            device.wait(Until.findObject(By.res(SearchAutomation.INPUT)), ADAPTIVE_INTERACTION_TIMEOUT_MS),
        ) { "reader search input did not open" }
        input.text = SEARCH_QUERY

        recreate()

        assertTrue("open reader search did not survive recreation", harness.waitForResource(SEARCH_PANEL))
        val restoredInput = checkNotNull(
            device.wait(Until.findObject(By.res(SearchAutomation.INPUT)), ADAPTIVE_INTERACTION_TIMEOUT_MS),
        ) { "restored reader search input did not open" }
        assertEquals("reader search query did not survive recreation", SEARCH_QUERY, restoredInput.text)
        assertTrue(device.pressKeyCode(KeyEvent.KEYCODE_ESCAPE))
        assertTrue("Escape did not dismiss the restored reader search", harness.waitUntilGone(SEARCH_PANEL))
        assertTrue(harness.waitForResource(ID_READER_SURFACE))
    }

    /** The deep-reading overlay reopens on the same logical pasuk after recreation. */
    @Test
    fun focusedPasukSurvivesActivityRecreation() {
        harness.assumeProductShellLane()
        harness.launchReader()
        val surface = checkNotNull(instrumentation.awaitReaderSurface(ADAPTIVE_CONTENT_TIMEOUT_MS))
        instrumentation.runOnMainSync {
            val load = surface.controller.loads.loadState(surface.displayedPerekId)
            val pasuk = (load as PerekReaderController.LoadState.Loaded).payload.pesukim.first()
            surface.perushimChrome.focusedPasuk.open(pasuk, playPreview = false)
        }
        assertTrue("focused pasuk did not open", harness.waitForResource(FOCUSED_PASUK))
        val focusedBefore = focusedPasukNum(surface)
        assertTrue("focused pasuk number was not published before recreation", focusedBefore > 0)

        recreate()

        assertTrue(
            "focused pasuk did not survive recreation",
            harness.waitForResource(FOCUSED_PASUK, ADAPTIVE_CONTENT_TIMEOUT_MS),
        )
        assertTrue(
            "focused pasuk scripture did not render after recreation",
            harness.waitForResource(FOCUSED_PASUK_TEXT, ADAPTIVE_CONTENT_TIMEOUT_MS),
        )
        // Compose can move the AndroidView through a transient native host while the
        // restored layout settles; read the surface attached after the UI wait.
        val restoredSurface = checkNotNull(instrumentation.awaitReaderSurface(ADAPTIVE_CONTENT_TIMEOUT_MS))
        assertEquals(
            "focused pasuk moved to a different pasuk across recreation",
            focusedBefore,
            focusedPasukNum(restoredSurface),
        )
    }

    /** The foreground reader menu keeps horizontal keys and closes without popping the reader. */
    @Test
    fun escapeClosesReaderMenuAndLeavesChapterUnchanged() {
        harness.assumeProductShellLane()
        harness.launchReader()
        harness.clickResource(READER_MENU_BUTTON)
        assertTrue(harness.waitForResource(READER_MENU))
        val surface = checkNotNull(instrumentation.awaitReaderSurface(ADAPTIVE_CONTENT_TIMEOUT_MS))
        instrumentation.runOnMainSync {
            val row = surface.menuOverlayFrame.findViewById<android.view.View>(R.id.TikkunKorimCheckBox)
            assertTrue("the menu row did not take keyboard focus", row.requestFocusFromTouch())
        }
        assertTrue(device.pressKeyCode(KeyEvent.KEYCODE_DPAD_LEFT))
        assertTrue(harness.waitForResource(READER_MENU))
        assertTrue(device.pressKeyCode(KeyEvent.KEYCODE_ESCAPE))
        assertTrue(harness.waitUntilGone(READER_MENU))
        assertTrue(harness.waitForResource(ID_READER_SURFACE))
        instrumentation.runOnMainSync { assertEquals(ADAPTIVE_TEST_PEREK_ID, surface.displayedPerekId) }
    }

    /** The search filter's Escape closes only the modal window, not the reader search. */
    @Test
    fun escapeClosesReaderSearchFilterWithoutClosingSearch() {
        harness.assumeProductShellLane()
        harness.launchReader()
        val surface = checkNotNull(instrumentation.awaitReaderSurface(ADAPTIVE_CONTENT_TIMEOUT_MS))
        instrumentation.runOnMainSync { checkNotNull(surface.searchOverlay).open() }
        harness.clickResource(SEARCH_KINDS_TAB)
        assertTrue(harness.waitForResource(SEARCH_SHEET))
        assertTrue(device.pressKeyCode(KeyEvent.KEYCODE_ESCAPE))
        assertTrue("Escape did not close the search filter", harness.waitUntilGone(SEARCH_SHEET))
        assertTrue("Escape closed the parent search", harness.waitForResource(SEARCH_PANEL))
    }

    /** Escape closes the menu before the focused pasuk below it. */
    @Test
    fun escapeClosesReaderMenuBeforeFocusedPasuk() {
        harness.assumeProductShellLane()
        harness.launchReader()
        val surface = checkNotNull(instrumentation.awaitReaderSurface(ADAPTIVE_CONTENT_TIMEOUT_MS))
        instrumentation.runOnMainSync {
            val load = surface.controller.loads.loadState(surface.displayedPerekId)
            val pasuk = (load as PerekReaderController.LoadState.Loaded).payload.pesukim.first()
            surface.perushimChrome.focusedPasuk.open(pasuk, playPreview = false)
        }
        assertTrue(harness.waitForResource(FOCUSED_PASUK))
        harness.clickResource(READER_MENU_BUTTON)
        assertTrue(harness.waitForResource(READER_MENU))
        assertTrue(device.pressKeyCode(KeyEvent.KEYCODE_ESCAPE))
        assertTrue("the first Escape did not close the reader menu", harness.waitUntilGone(READER_MENU))
        assertTrue("the first Escape closed the focused pasuk", harness.waitForResource(FOCUSED_PASUK))
        assertTrue(device.pressKeyCode(KeyEvent.KEYCODE_ESCAPE))
        assertTrue(harness.waitUntilGone(FOCUSED_PASUK))
    }

    /** Reads the overlay's logical pasuk identity on the UI thread. */
    private fun focusedPasukNum(surface: PerekReaderSurface): Int {
        val pasukNum = AtomicInteger()
        instrumentation.runOnMainSync {
            pasukNum.set(surface.perushimChrome.focusedPasuk.overlay.focusedPasukNum)
        }
        return pasukNum.get()
    }

    private fun recreate() {
        val original = checkNotNull(instrumentation.resumedActivity())
        val recreated = checkNotNull(instrumentation.recreateAndAwaitResumed(original, ADAPTIVE_STARTUP_TIMEOUT_MS))
        assertNotSame(original, recreated)
    }
}

private const val EXIT_PROMPT = "ExitConfirmationCard"
private const val READER_MENU = "ReaderMenuOverlay"
private const val READER_MENU_BUTTON = "ReaderMenuButton"
private const val FOCUSED_PASUK = "FocusedPasukOverlay"
private const val FOCUSED_PASUK_TEXT = "FocusedPasukText"
private const val SEARCH_PANEL = "SearchPanel"
private const val SEARCH_KINDS_TAB = "SearchKindsTab"
private const val SEARCH_SHEET = "SearchSheet"
private const val READER_SEARCH_ACTION = "חיפוש בפרק"
private const val SEARCH_QUERY = "שמים"
