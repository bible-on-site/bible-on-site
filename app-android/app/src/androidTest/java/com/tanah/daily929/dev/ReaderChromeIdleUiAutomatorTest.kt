package com.tanah.daily929.dev

import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import com.tanah.daily929.dev.reader.ui.PerekReaderController
import com.tanah.daily929.dev.reader.ui.ReaderLandingTarget
import java.io.File
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Checks native reader chrome against real scripture gestures on the product shell. */
@RunWith(AndroidJUnit4::class)
class ReaderChromeIdleUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext
    private val device = UiDevice.getInstance(instrumentation)
    private val title = By.res(AUTOMATION_PACKAGE, "PerekSource")
    private val dock = By.res(AUTOMATION_PACKAGE, "ReaderBottomBarSurface")

    /** Movement keeps both controls accessible until idle; the start edge retains its toolbar. */
    @Test
    fun scrollingRevealsChromeUntilIdleAndKeepsToolbarAtStart() {
        launchReader()

        swipeScripture(towardEnd = true)
        assertTrue("toolbar hid on scroll instead of on idle", device.hasObject(title))
        assertTrue("dock hid on scroll instead of on idle", device.hasObject(dock))
        screenshot("reader-chrome-scrolling.png")
        assertTrue("toolbar did not hide on idle", device.wait(Until.gone(title), IDLE_TIMEOUT_MS) == true)
        assertTrue("dock did not hide on idle", device.wait(Until.gone(dock), IDLE_TIMEOUT_MS) == true)
        screenshot("reader-chrome-idle.png")

        swipeScripture(towardEnd = false)
        assertTrue("scroll did not reveal the toolbar", device.hasObject(title))
        assertTrue("scroll did not reveal the dock", device.hasObject(dock))
        assertTrue("dock remained visible away from the end", device.wait(Until.gone(dock), IDLE_TIMEOUT_MS) == true)
        assertTrue("toolbar disappeared at the start edge", device.hasObject(title))

        swipeScripture(towardEnd = false)
        assertTrue("a drag against the start edge did not reveal the dock", device.hasObject(dock))
        assertTrue("dock did not hide again at the start edge", device.wait(Until.gone(dock), IDLE_TIMEOUT_MS) == true)
    }

    /** A same-perek landing replaces the idle start-edge chrome with end-edge chrome. */
    @Test
    fun landingAtEndUpdatesIdleChrome() {
        launchReader()
        swipeScripture(towardEnd = true)
        swipeScripture(towardEnd = false)
        assertTrue("dock did not hide at the start", device.wait(Until.gone(dock), IDLE_TIMEOUT_MS) == true)
        assertTrue("toolbar not visible at the start", device.hasObject(title))

        val surface = checkNotNull(instrumentation.awaitReaderSurface(STARTUP_TIMEOUT_MS))
        instrumentation.runOnMainSync {
            val state = surface.controller.loads.loadState(surface.displayedPerekId)
            val pasuk = (state as PerekReaderController.LoadState.Loaded).payload.pesukim.last()
            surface.openLandingOnCurrentPage(ReaderLandingTarget.Pasuk(pasuk.pasukNum))
        }
        assertTrue("dock did not appear at the landed end", device.wait(Until.hasObject(dock), IDLE_TIMEOUT_MS) == true)
        assertTrue("toolbar remained visible after landing", device.wait(Until.gone(title), IDLE_TIMEOUT_MS) == true)
    }

    /** Focused pasuk temporarily reveals idle chrome without disarming its next hide. */
    @Test
    fun chromeHidesAgainAfterClosingFocusedPasuk() {
        launchReader()
        swipeScripture(towardEnd = true)
        assertTrue("dock did not hide before focus", device.wait(Until.gone(dock), IDLE_TIMEOUT_MS) == true)

        val surface = checkNotNull(instrumentation.awaitReaderSurface(STARTUP_TIMEOUT_MS))
        instrumentation.runOnMainSync {
            val state = surface.controller.loads.loadState(surface.displayedPerekId)
            val pasuk = (state as PerekReaderController.LoadState.Loaded).payload.pesukim.first()
            surface.pageCallbacks.onPasukDoubleTap(pasuk)
        }
        val focused = By.res(AUTOMATION_PACKAGE, "FocusedPasukOverlay")
        assertTrue("focused pasuk did not open", device.wait(Until.hasObject(focused), IDLE_TIMEOUT_MS) == true)
        assertTrue("Back did not close focused pasuk", device.pressBack())
        assertTrue("focused pasuk remained open", device.wait(Until.gone(focused), IDLE_TIMEOUT_MS) == true)
        assertTrue("dock remained visible after focus closed", device.wait(Until.gone(dock), IDLE_TIMEOUT_MS) == true)
        assertTrue("toolbar remained visible after focus closed", device.wait(Until.gone(title), IDLE_TIMEOUT_MS) == true)
    }

    private fun launchReader() {
        context.startActivity(
            Intent(Intent.ACTION_VIEW, Uri.parse("https://xn--febl3a.com/929/1"))
                .setPackage(context.packageName)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK),
        )
        val pasuk = By.res(AUTOMATION_PACKAGE, "PasukText")
        assertTrue("scripture did not load", device.wait(Until.hasObject(pasuk), STARTUP_TIMEOUT_MS) == true)
        assertTrue("toolbar not visible on entry", device.hasObject(title))
        assertTrue("dock not visible on entry", device.hasObject(dock))
    }

    private fun swipeScripture(towardEnd: Boolean) {
        val scroll = checkNotNull(device.findObject(By.res(AUTOMATION_PACKAGE, "PasukimCollection")))
        val bounds = scroll.visibleBounds
        val inset = bounds.height() / if (towardEnd) 3 else 4
        val top = bounds.top + inset
        val bottom = bounds.bottom - inset
        val start = if (towardEnd) bottom else top
        val end = if (towardEnd) top else bottom
        assertTrue("scripture swipe was not injected", device.swipe(bounds.centerX(), start, bounds.centerX(), end, 24))
    }

    private fun screenshot(name: String) {
        val directory = checkNotNull(context.getExternalFilesDir(null))
        val bitmap = checkNotNull(instrumentation.uiAutomation.takeScreenshot())
        try {
            File(directory, name).outputStream().use { output ->
                assertTrue("could not save screenshot", bitmap.compress(Bitmap.CompressFormat.PNG, 100, output))
            }
        } finally {
            bitmap.recycle()
        }
    }

    private companion object {
        const val AUTOMATION_PACKAGE = "com.tanah.daily929"
        const val STARTUP_TIMEOUT_MS = 30_000L
        const val IDLE_TIMEOUT_MS = 5_000L
    }
}
