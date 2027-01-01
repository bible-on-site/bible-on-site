package com.tanah.daily929.dev

import android.app.Instrumentation
import android.content.Intent
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import com.tanah.daily929.dev.preferences.AndroidPreferenceKeyValueStore
import com.tanah.daily929.dev.preferences.AppPreferences
import org.junit.Assert.assertTrue

/** Starts the shipped activity offline on Home from default preferences, and puts the device back afterwards. */
internal class HomeShellRobot(instrumentation: Instrumentation) {
    private val context = instrumentation.targetContext
    val device: UiDevice = UiDevice.getInstance(instrumentation)
    val preferences = AppPreferences(AndroidPreferenceKeyValueStore(context))
    private var restorePreferences: () -> Unit = {}

    fun startOffline() {
        val perekToLoad = preferences.perekToLoad
        val lastLearnt = preferences.lastLearntPerek
        val masora = preferences.masoraMenuEnabled
        val backButton = preferences.inAppBackButton
        restorePreferences = {
            preferences.perekToLoad = perekToLoad
            preferences.lastLearntPerek = lastLearnt
            preferences.masoraMenuEnabled = masora
            preferences.inAppBackButton = backButton
        }
        preferences.perekToLoad = 0
        preferences.masoraMenuEnabled = false
        preferences.inAppBackButton = AppPreferences.IN_APP_BACK_SHOW
        device.executeShellCommand("cmd connectivity airplane-mode enable")
        val launch = checkNotNull(context.packageManager.getLaunchIntentForPackage(context.packageName))
        context.startActivity(launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
        resource("HomeScrollView", STARTUP_TIMEOUT_MS)
        // The MAUI-parity home is tall enough that the card starts below the fold
        // on reduced display sizes; bring it into the visible accessibility tree
        // before waiting on its loaded, clickable state.
        scrollTo("HomeDailyPerek")
        assertTrue(
            device.wait(Until.hasObject(res("HomeDailyPerek").clickable(true)), STARTUP_TIMEOUT_MS) == true,
        )
    }

    fun restore() {
        device.executeShellCommand("cmd connectivity airplane-mode disable")
        restorePreferences()
    }

    fun res(name: String): BySelector = By.res(AUTOMATION_PACKAGE, name)

    fun resource(name: String, timeoutMs: Long = TIMEOUT_MS): UiObject2 =
        checkNotNull(device.wait(Until.findObject(res(name)), timeoutMs)) { "Missing resource $name" }

    fun shows(selector: BySelector): Boolean = device.wait(Until.hasObject(selector), TIMEOUT_MS) == true

    fun hides(selector: BySelector): Boolean = device.wait(Until.gone(selector), TIMEOUT_MS) == true

    fun enableMasora() {
        scrollTo("HomePreferences").click()
        resource("SettingsPerekRow").click()
        resource("MasoraMenuEnabledSwitch").click()
        resource("TopBarHomeButton").click()
        resource("HomeScrollView")
    }

    fun scrollTo(name: String): UiObject2 = checkNotNull(findByScrolling(name)) { "Missing home node $name" }

    /** Finds a home node clear of the capsule, searching down from the current position and then back up. */
    fun findByScrolling(name: String): UiObject2? {
        for (direction in listOf(Direction.DOWN, Direction.UP)) {
            // UiObject2.scroll decides its return value from accessibility scroll events
            // that Compose does not emit in the expected shape, so it reports false even
            // while physically scrolling. The scan therefore ignores that return value
            // and detects the end of the page from the content positions themselves:
            // when a scroll gesture stops moving anything, the page is exhausted.
            var attempts = 0
            var immobileAttempts = 0
            while (attempts < MAX_SCROLL_ATTEMPTS) {
                attempts++
                device.findObject(res(name))
                    ?.takeIf { it.visibleBounds.centerY() < device.displayHeight * 9 / 10 }
                    ?.let { return it }
                val page = checkNotNull(device.wait(Until.findObject(By.scrollable(true)), TIMEOUT_MS))
                page.setGestureMarginPercentage(SCROLL_MARGIN)
                val before = contentPositions()
                page.scroll(direction, SCROLL_PERCENT)
                // One motionless gesture can be a dropped input event under load;
                // only two in a row prove the page is exhausted in this direction.
                immobileAttempts = if (contentPositions() == before) immobileAttempts + 1 else 0
                if (immobileAttempts == 2) {
                    break
                }
            }
        }
        return device.findObject(res(name))
    }

    /** Positions of every automation node, as the fingerprint of where the page is scrolled to. */
    private fun contentPositions(): String {
        // Compose recycles accessibility nodes while the page settles, so a node
        // findObjects just returned can already be stale when read. Retrying the
        // whole read is safe: a failed attempt yields a unique sentinel, never a
        // duplicate fingerprint, so it cannot fake an end-of-page detection.
        repeat(FINGERPRINT_ATTEMPTS) {
            val fingerprint = try {
                device
                    .findObjects(By.res(java.util.regex.Pattern.compile("^\\Q$AUTOMATION_PACKAGE:id/\\E.*")))
                    .joinToString("|") { "${it.resourceName}${it.visibleBounds.toShortString()}" }
            } catch (_: androidx.test.uiautomator.StaleObjectException) {
                null
            }
            if (fingerprint != null) {
                return fingerprint
            }
        }
        return "unstable-${System.nanoTime()}"
    }

    private companion object {
        const val AUTOMATION_PACKAGE = "com.tanah.daily929"
        const val STARTUP_TIMEOUT_MS = 30_000L
        const val TIMEOUT_MS = 5_000L
        const val SCROLL_MARGIN = 0.2f
        const val SCROLL_PERCENT = 0.5f
        const val MAX_SCROLL_ATTEMPTS = 40
        const val FINGERPRINT_ATTEMPTS = 3
    }
}
