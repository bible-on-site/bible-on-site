package com.tanah.daily929.dev

import android.content.Intent
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Device regression for global search and reader navigation on adaptive windows. */
@RunWith(AndroidJUnit4::class)
class GlobalSearchReadingPositionTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val device = UiDevice.getInstance(instrumentation)

    /** Returning from rail Preferences restores a pasuk reached by scrolling from a search result. */
    @Test
    fun backFromRailPreferencesRestoresTheSearchReaderPasuk() {
        val context = instrumentation.targetContext
        val launch = checkNotNull(context.packageManager.getLaunchIntentForPackage(context.packageName))
        context.startActivity(launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
        val searchButton = By.res(AUTOMATION_PACKAGE, "HomeGlobalSearch")
        val search = checkNotNull(device.wait(Until.findObject(searchButton), WAIT_MS))
        assumeTrue("Requires a window with the adaptive rail", device.hasObject(By.res(AUTOMATION_PACKAGE, RAIL_PREFS)))
        search.click()
        val input = checkNotNull(device.wait(Until.findObject(By.res(AUTOMATION_PACKAGE, "PerekSearchInput")), WAIT_MS))
        input.click()
        input.text = "1"
        device.pressBack()
        val result = By.res(AUTOMATION_PACKAGE, "SearchResultTitle").text("בראשית א")
        checkNotNull(device.wait(Until.findObject(result), WAIT_MS)).click()

        val beginning = checkNotNull(device.wait(Until.findObject(pasuk), WAIT_MS)).text
        val readingColumn = checkNotNull(device.findObject(By.res(AUTOMATION_PACKAGE, "PasukimCollection")))
        val viewport = readingColumn.visibleBounds
        device.swipe(
            viewport.centerX(), viewport.bottom - viewport.height() / 6,
            viewport.centerX(), viewport.top + viewport.height() / 6, SWIPE_STEPS,
        )
        device.waitForIdle()
        val scrolled = checkNotNull(device.findObject(pasuk)).text
        assertTrue("Swipe must move past the beginning", scrolled != beginning)
        checkNotNull(device.findObject(By.res(AUTOMATION_PACKAGE, RAIL_PREFS))).click()
        assertTrue("Preferences did not replace the reader", device.wait(Until.gone(pasuk), WAIT_MS))
        device.pressBack()

        assertNotNull("The reader did not return to the scrolled pasuk", device.wait(
            Until.findObject(pasuk.text(scrolled)),
            WAIT_MS,
        ))
        assertTrue("The reader returned to the beginning", !device.hasObject(pasuk.text(beginning)))
    }

    private val pasuk get() = By.res(AUTOMATION_PACKAGE, "PasukText")

    private companion object {
        const val AUTOMATION_PACKAGE = "com.tanah.daily929"
        const val RAIL_PREFS = "AdaptiveNavPreferences"
        const val WAIT_MS = 20_000L
        const val SWIPE_STEPS = 90
    }
}
