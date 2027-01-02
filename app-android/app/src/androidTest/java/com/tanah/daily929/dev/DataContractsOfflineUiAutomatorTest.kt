package com.tanah.daily929.dev

import android.net.ConnectivityManager
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.UiScrollable
import androidx.test.uiautomator.UiSelector
import androidx.test.uiautomator.Until
import com.tanah.daily929.dev.preferences.AndroidPreferenceKeyValueStore
import com.tanah.daily929.dev.preferences.AppPreferences
import org.junit.After
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * data-contracts AC-3 smoke evidence: the parasha, masora and commentary surfaces
 * read their bundled databases in one uninterrupted zero-network session, including
 * the local materialization of the bundled commentary notes payload.
 */
@RunWith(AndroidJUnit4::class)
class DataContractsOfflineUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val harness = AdaptiveDeviceHarness(instrumentation)
    private val device = harness.device
    private val network = checkNotNull(harness.context.getSystemService(ConnectivityManager::class.java))
    private var wasAirplaneModeOn = false

    /** Restores connectivity as it was before the journey. */
    @After
    fun restoreConnectivity() {
        if (!wasAirplaneModeOn) {
            device.executeShellCommand("cmd connectivity airplane-mode disable")
        }
    }

    /** Parasha, masora and inline commentary all render in a single airplane-mode session. */
    @Test
    fun airplaneModeReadsParashaMasoraAndCommentaryFromBundledDatabases() {
        harness.assumeProductShellLane()
        val preferences = AppPreferences(AndroidPreferenceKeyValueStore(harness.context))
        val originalMasoraMenu = preferences.masoraMenuEnabled
        val originalPerek = preferences.lastLearntPerek
        preferences.masoraMenuEnabled = true
        preferences.lastLearntPerek = null
        wasAirplaneModeOn = device.executeShellCommand("cmd connectivity airplane-mode").trim() == "enabled"
        device.executeShellCommand("cmd connectivity airplane-mode enable")
        try {
            assertParashaReadsOffline()
            assertMasoraReadsOffline()
            assertCommentaryReadsOffline()
            assertNull("a network became active during the offline journey", network.activeNetwork)
        } finally {
            preferences.masoraMenuEnabled = originalMasoraMenu
            preferences.lastLearntPerek = originalPerek
        }
    }

    /** tanah_reading_unit(_range) and the tanah_parasha_* aliyah layers render the first parasha. */
    private fun assertParashaReadsOffline() {
        harness.launchHome()
        scrollHomeTo("HomeParasha").click()
        await(By.res(ADAPTIVE_AUTOMATION_PACKAGE, "ParashaListScreen"))
        await(
            By.res(ADAPTIVE_AUTOMATION_PACKAGE, "ParashaRow").hasDescendant(By.text(BERESHIT)),
        ).click()
        await(
            By.res(ADAPTIVE_AUTOMATION_PACKAGE, "ParashaReaderScreen").desc("פרשת $BERESHIT"),
        )
        await(By.res(ADAPTIVE_AUTOMATION_PACKAGE, "ParashaPasukRow"))
        device.pressBack()
        await(By.res(ADAPTIVE_AUTOMATION_PACKAGE, "ParashaListScreen"))
        device.pressBack()
    }

    /** tanah_reading_unit division rows render the first masora sidra with its closing break. */
    private fun assertMasoraReadsOffline() {
        harness.launchHome()
        scrollHomeTo("HomeMasora").click()
        await(By.res(ADAPTIVE_AUTOMATION_PACKAGE, "MasoraReaderSurface"))
        await(By.text("בראשית פרשה א"))
        await(By.res(ADAPTIVE_AUTOMATION_PACKAGE, "MasoraRowsList"))
        device.pressBack()
    }

    /** The bundled notes payload materializes locally and decodes real inline commentary. */
    private fun assertCommentaryReadsOffline() {
        harness.launchReader(FIRST_PEREK)
        assertTrue(
            "offline reader did not render scripture before the commentary proof",
            harness.waitForResource(ID_PASUK_TEXT, ADAPTIVE_CONTENT_TIMEOUT_MS),
        )
        PerushimAcceptanceFixtures.installPerushimPackFromReader(harness)
        PerushimAcceptanceFixtures.returnToReader(harness)
        PerushimAcceptanceFixtures.openPerushimSelector(harness)
        PerushimAcceptanceFixtures.selectFirstInlinePerush(harness)
        assertTrue(
            "inline commentary did not render from the offline-materialized notes pack",
            harness.waitForResource(ID_INLINE_PERUSH_NAME, ADAPTIVE_CONTENT_TIMEOUT_MS),
        )
    }

    private fun scrollHomeTo(tileId: String): UiObject2 {
        val home = UiScrollable(UiSelector().resourceId("$ADAPTIVE_AUTOMATION_PACKAGE:id/HomeScrollView"))
        assertTrue(
            "the $tileId tile did not scroll into view",
            home.scrollIntoView(UiSelector().resourceId("$ADAPTIVE_AUTOMATION_PACKAGE:id/$tileId")),
        )
        return await(By.res(ADAPTIVE_AUTOMATION_PACKAGE, tileId))
    }

    private fun await(selector: BySelector, timeoutMs: Long = ADAPTIVE_CONTENT_TIMEOUT_MS): UiObject2 =
        checkNotNull(device.wait(Until.findObject(selector), timeoutMs)) {
            "missing offline node: $selector"
        }

    private companion object {
        private const val BERESHIT = "בראשית"
        private const val FIRST_PEREK = 1
        private const val ID_INLINE_PERUSH_NAME = "InlinePerushName"
    }
}
