package com.tanah.daily929.dev

import android.view.KeyEvent
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.tanah.daily929.dev.reader.ui.PerekReaderController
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
        assertTrue(device.pressBack())
        assertTrue(harness.waitForResource(EXIT_PROMPT))
        recreate()
        assertTrue("exit prompt did not survive recreation", harness.waitForResource(EXIT_PROMPT))
        assertTrue(device.pressKeyCode(KeyEvent.KEYCODE_ESCAPE))
        assertTrue("Escape did not dismiss the exit prompt", harness.waitUntilGone(EXIT_PROMPT))
        assertTrue(harness.waitForResource(ID_HOME_SCROLL))
        assertTrue(device.pressBack())
        assertTrue("back did not reopen the exit prompt after Escape", harness.waitForResource(EXIT_PROMPT))
    }

    /** The foreground reader menu keeps horizontal keys and closes without popping the reader. */
    @Test
    fun escapeClosesReaderMenuAndLeavesChapterUnchanged() {
        harness.assumeProductShellLane()
        harness.launchReader()
        harness.clickResource("ReaderMenuButton")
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
        harness.clickResource("SearchKindsTab")
        assertTrue(harness.waitForResource("SearchSheet"))
        assertTrue(device.pressKeyCode(KeyEvent.KEYCODE_ESCAPE))
        assertTrue("Escape did not close the search filter", harness.waitUntilGone("SearchSheet"))
        assertTrue("Escape closed the parent search", harness.waitForResource("SearchPanel"))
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
        harness.clickResource("ReaderMenuButton")
        assertTrue(harness.waitForResource(READER_MENU))
        assertTrue(device.pressKeyCode(KeyEvent.KEYCODE_ESCAPE))
        assertTrue("the first Escape did not close the reader menu", harness.waitUntilGone(READER_MENU))
        assertTrue("the first Escape closed the focused pasuk", harness.waitForResource(FOCUSED_PASUK))
        assertTrue(device.pressKeyCode(KeyEvent.KEYCODE_ESCAPE))
        assertTrue(harness.waitUntilGone(FOCUSED_PASUK))
    }

    private fun recreate() {
        val original = checkNotNull(instrumentation.resumedActivity())
        val recreated = checkNotNull(instrumentation.recreateAndAwaitResumed(original, ADAPTIVE_STARTUP_TIMEOUT_MS))
        assertNotSame(original, recreated)
    }
}

private const val EXIT_PROMPT = "ExitConfirmationCard"
private const val READER_MENU = "ReaderMenuOverlay"
private const val FOCUSED_PASUK = "FocusedPasukOverlay"
