package com.tanah.daily929.dev

import android.content.Intent
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.UiScrollable
import androidx.test.uiautomator.UiSelector
import androidx.test.uiautomator.Until
import com.tanah.daily929.dev.preferences.AndroidPreferenceKeyValueStore
import com.tanah.daily929.dev.preferences.AppPreferences
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Walks the real internal product shell and bundled Masora corpus on a device. */
@RunWith(AndroidJUnit4::class)
class MasoraUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext
    private val device = UiDevice.getInstance(instrumentation)

    /** Opens Masora from home, moves in both directions, and picks a unit in a different sefer. */
    @Test
    fun opensAndNavigatesMasoraFromHome() {
        val preferences = AppPreferences(AndroidPreferenceKeyValueStore(context))
        val original = preferences.masoraMenuEnabled
        val originalPerek = preferences.lastLearntPerek
        preferences.masoraMenuEnabled = true
        preferences.lastLearntPerek = null
        try {
            launchMasoraFromHome()
            assertHeading("בראשית פרשה א")
            assertFalse(resource("MasoraPrevUnitButton").isEnabled)
            assertTrue(resource("MasoraClosingBreak").text == "פרשה פתוחה")
            assertTrue(device.wait(Until.hasObject(By.textStartsWith("בְּרֵאשִׁ֖ית")), CONTENT_TIMEOUT_MS))

            resource("MasoraNextUnitButton").click()
            assertHeading("בראשית פרשה ב")
            resource("MasoraPrevUnitButton").click()
            assertHeading("בראשית פרשה א")

            resource("MasoraUnitPickerButton").click()
            resource("MasoraUnitPickerDialog")
            text("שמות").click()
            text("שמות פרשה ב").click()
            assertHeading("שמות פרשה ב")
            assertTrue(resource("MasoraClosingBreak").text == "פרשה סתומה")

            device.pressBack()
            resource(HOME_SCROLL_ID)
        } finally {
            preferences.masoraMenuEnabled = original
            preferences.lastLearntPerek = originalPerek
        }
    }

    private fun launchMasoraFromHome() {
        context.startActivity(
            Intent(context, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK),
        )
        resource(HOME_SCROLL_ID, STARTUP_TIMEOUT_MS)
        val home = UiScrollable(UiSelector().resourceId(id(HOME_SCROLL_ID)))
        assertTrue(home.scrollIntoView(UiSelector().resourceId(id("HomeMasora"))))
        resource("HomeMasora").click()
        resource("MasoraReaderSurface")
    }

    private fun assertHeading(heading: String) {
        assertTrue(
            "Masora heading did not change to $heading",
            device.wait(Until.hasObject(By.res(id("MasoraHeading")).text(heading)), CONTENT_TIMEOUT_MS),
        )
    }

    private fun text(label: String): UiObject2 =
        checkNotNull(device.wait(Until.findObject(By.text(label)), CONTENT_TIMEOUT_MS)) { "Missing text $label" }

    private fun resource(name: String, timeout: Long = CONTENT_TIMEOUT_MS): UiObject2 =
        checkNotNull(device.wait(Until.findObject(By.res(id(name))), timeout)) { "Missing resource $name" }

    private fun id(name: String): String = "com.tanah.daily929:id/$name"

    private companion object {
        const val HOME_SCROLL_ID = "HomeScrollView"
        const val STARTUP_TIMEOUT_MS = 30_000L
        const val CONTENT_TIMEOUT_MS = 5_000L
    }
}
