package com.tanah.daily929.dev

import android.net.ConnectivityManager
import android.provider.Settings
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import com.tanah.daily929.dev.recitation.RecitationState
import com.tanah.daily929.dev.search.ui.SearchAutomation
import org.junit.After
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Product-shell verification of perek-reader AC-11 with the device disconnected. */
@RunWith(AndroidJUnit4::class)
class PerekOfflineReadingUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val harness = AdaptiveDeviceHarness(instrumentation)
    private val device = harness.device
    private val network = checkNotNull(harness.context.getSystemService(ConnectivityManager::class.java))

    /** Removes the synthetic recording installed by the recitation case. */
    @After
    fun tearDown() {
        instrumentation.resetRecitationState()
    }

    /** Corpus-edge perakim render in airplane mode, and an RTL touch turn loads its offline neighbour. */
    @Test
    fun airplaneModeReadsCorpusEdgesAndAdjacentTurnOffline() = withAirplaneMode {
        assertOfflinePerek(FIRST_PEREK, FIRST_PEREK_SOURCE)

        val viewport = harness.requireBounds("PasukimCollection", ADAPTIVE_CONTENT_TIMEOUT_MS)
        val margin = viewport.width() / SWIPE_MARGIN_DIVISOR
        val y = viewport.centerY()
        assertTrue(
            "the offline reader did not accept the RTL turn swipe",
            device.swipe(viewport.right - margin, y, viewport.left + margin, y, SWIPE_STEPS),
        )
        assertPerekSource(SECOND_PEREK_SOURCE)
        assertTrue(
            "the offline neighbour did not render scripture",
            harness.waitForResource(ID_PASUK_TEXT, ADAPTIVE_CONTENT_TIMEOUT_MS),
        )

        assertOfflinePerek(MIDDLE_PEREK, MIDDLE_PEREK_SOURCE)
        assertOfflinePerek(FINAL_PEREK, FINAL_PEREK_SOURCE)
        assertNull(NETWORK_ACTIVE_ERROR, network.activeNetwork)
    }

    /** The floating chapter search serves the local verse index while the device is offline. */
    @Test
    fun airplaneModeChapterSearchServesLocalPasukResults() = withAirplaneMode {
        harness.launchReader(FIRST_PEREK)
        harness.clickResource("ReaderMenuButton", ADAPTIVE_CONTENT_TIMEOUT_MS)
        await(By.text("חיפוש בפרק")).click()
        val input = await(By.res(SearchAutomation.INPUT))
        input.click()
        input.text = "שמים"
        device.pressEnter()

        await(
            By.res(SearchAutomation.RESULT_TITLE).textStartsWith(FIRST_PEREK_SOURCE),
            ADAPTIVE_INSTALL_TIMEOUT_MS,
        )
        assertNull(NETWORK_ACTIVE_ERROR, network.activeNetwork)
    }

    /** An installed recording still reaches the production decoder and player while offline. */
    @Test
    fun airplaneModePlaysInstalledRecitationOffline() = withAirplaneMode {
        harness.launchReader()
        val surface = instrumentation.readerSurface()
        instrumentation.installRecitationFixture(surface)

        harness.clickResource(ID_HEADER_PLAY)
        instrumentation.await("offline recitation playback") {
            surface.playingState == RecitationState.PLAYING && surface.recitation.recitingWord != null
        }
        assertNull(NETWORK_ACTIVE_ERROR, network.activeNetwork)
    }

    private fun assertOfflinePerek(perekId: Int, source: String) {
        harness.launchReader(perekId)
        assertPerekSource(source)
    }

    private fun assertPerekSource(source: String) {
        assertTrue(
            "offline reader did not show $source",
            device.wait(
                Until.hasObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, "PerekSource").text(source)),
                ADAPTIVE_CONTENT_TIMEOUT_MS,
            ) == true,
        )
    }

    private fun await(selector: BySelector, timeoutMs: Long = ADAPTIVE_CONTENT_TIMEOUT_MS): UiObject2 =
        checkNotNull(device.wait(Until.findObject(selector), timeoutMs)) {
            "missing offline reader node: $selector"
        }

    private fun withAirplaneMode(block: () -> Unit) {
        harness.assumeProductShellLane()
        val context = harness.context
        val wasAirplaneMode = Settings.Global.getInt(
            context.contentResolver,
            Settings.Global.AIRPLANE_MODE_ON,
            0,
        ) == 1
        val wasWifiOn = device.executeShellCommand("settings get global wifi_on").trim() in setOf("1", "2")
        val wasMobileDataOn = device.executeShellCommand("settings get global mobile_data").trim() == "1"
        try {
            device.executeShellCommand("cmd connectivity airplane-mode enable")
            device.executeShellCommand("svc wifi disable")
            device.executeShellCommand("svc data disable")
            assertTrue(
                "default network did not disconnect in airplane mode",
                device.wait({ network.activeNetwork == null }, ADAPTIVE_CONTENT_TIMEOUT_MS),
            )
            block()
        } finally {
            val airplane = if (wasAirplaneMode) ENABLE else DISABLE
            val wifi = if (wasWifiOn) ENABLE else DISABLE
            val data = if (wasMobileDataOn) ENABLE else DISABLE
            device.executeShellCommand("cmd connectivity airplane-mode $airplane")
            device.executeShellCommand("svc wifi $wifi")
            device.executeShellCommand("svc data $data")
        }
    }
}

private const val FIRST_PEREK = 1
private const val FIRST_PEREK_SOURCE = "בראשית א"
private const val SECOND_PEREK_SOURCE = "בראשית ב"
private const val MIDDLE_PEREK = 465
private const val MIDDLE_PEREK_SOURCE = "יחזקאל יג"
private const val FINAL_PEREK = 929
private const val FINAL_PEREK_SOURCE = "דברי הימים ב לו"
private const val SWIPE_MARGIN_DIVISOR = 5
private const val SWIPE_STEPS = 12
private const val NETWORK_ACTIVE_ERROR = "network unexpectedly remained active in airplane mode"
private const val ENABLE = "enable"
private const val DISABLE = "disable"
