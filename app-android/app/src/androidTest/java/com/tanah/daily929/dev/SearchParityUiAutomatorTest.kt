package com.tanah.daily929.dev

import android.content.Context
import android.net.ConnectivityManager
import android.os.SystemClock
import android.provider.Settings
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import com.tanah.daily929.dev.search.SearchKind
import com.tanah.daily929.dev.search.SearchKindAvailability
import com.tanah.daily929.dev.search.SearchRemoteServices
import com.tanah.daily929.dev.search.index.AndroidSearchIndexContentSources
import com.tanah.daily929.dev.search.ui.SearchAutomation
import com.tanah.daily929.dev.search.ui.SearchCopy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Offline global-search parity: availability copy, result ordering, superseded queries and delivered index. */
@RunWith(AndroidJUnit4::class)
class SearchParityUiAutomatorTest {
    private val harness = AdaptiveDeviceHarness(InstrumentationRegistry.getInstrumentation())
    private val device = harness.device

    /** search#AC-1 and search#AC-5: local kinds serve, screens rank first in both sorts, remote kinds say why not. */
    @Test
    fun airplaneModeServesLocalKindsWithScreensFirstAndExplainsRemoteKinds() = offline {
        openSearch()
        query("תרומה")
        device.pressEnter()
        await(By.res(SearchAutomation.RESULT_TITLE).text(PASUK_HIT), ADAPTIVE_INSTALL_TIMEOUT_MS)
        assertEquals(SCREEN_HIT, titles().first())
        await(By.textContains(SearchRemoteServices.ARTICLES_OFFLINE_MESSAGE))
        await(By.textContains(SearchKindAvailability.offlineMessage(SearchKind.TANAHPEDIA)))
        await(By.res(SearchAutomation.SORT_BUTTON)).click()
        await(By.res(SearchAutomation.SORT_GENERATION)).click()
        await(By.res(SearchAutomation.STATUS).textContains("תוצאות"))
        await(By.res(SearchAutomation.RESULT_TITLE).text(SCREEN_HIT))
        assertEquals(SCREEN_HIT, titles().first())

        query("שמות כה")
        await(By.res(SearchAutomation.RESULT_TITLE).text("שמות כה"))
    }

    /** search#AC-3: replacing a query while it runs never leaves its results visible. */
    @Test
    fun replacingAQueryNeverShowsTheSupersededResults() = offline {
        openSearch()
        query("תרומה")
        SystemClock.sleep(PAST_DEBOUNCE_MS)
        query("עלון")
        awaitResults()
        SystemClock.sleep(PAST_DEBOUNCE_MS)
        assertEquals(listOf("עלון יומי"), titles())
    }

    /** search#AC-8: the first commentary search after a pack install is served by the delivered index. */
    @Test
    fun firstCommentarySearchAfterPackInstallUsesTheDeliveredIndex() = offline {
        check(AndroidSearchIndexContentSources.SEARCH_INDEX_PAYLOAD_ASSET_NAME in assetNames()) {
            "Build with the CI search-index artifact (hebrew_search.sqlite.gz) in the perushim_notes asset pack"
        }
        openSearch()
        query("כלומר")
        await(By.res(SearchAutomation.STATUS).text(SearchCopy.NO_RESULTS), ADAPTIVE_INSTALL_TIMEOUT_MS)
        await(By.textContains(SearchKindAvailability.COMMENTARY_DOWNLOAD_HINT))
        await(By.res(SearchAutomation.DOWNLOAD_LINK)).click()
        await(By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_REMOVE_PERUSHIM), ADAPTIVE_INSTALL_TIMEOUT_MS)

        openSearch()
        query("כלומר")
        awaitResults()
        assertTrue("expected commentary hits: ${titles()}", titles().all { " - " in it })
        assertFalse(device.hasObject(By.res(SearchAutomation.DOWNLOAD_LINK)))
    }

    private fun assetNames(): List<String> = harness.context.assets.list("").orEmpty().toList()

    private fun openSearch() {
        harness.launchHome()
        await(By.res(ADAPTIVE_AUTOMATION_PACKAGE, "HomeGlobalSearch")).click()
    }

    private fun query(text: String) {
        await(By.res(SearchAutomation.INPUT)).text = text
    }

    private fun awaitResults(timeoutMs: Long = ADAPTIVE_CONTENT_TIMEOUT_MS) {
        await(By.res(SearchAutomation.RESULT_TITLE), timeoutMs)
    }

    private fun titles(): List<String> = device.findObjects(By.res(SearchAutomation.RESULT_TITLE)).map { it.text }

    private fun await(selector: BySelector, timeoutMs: Long = ADAPTIVE_CONTENT_TIMEOUT_MS): UiObject2 =
        checkNotNull(device.wait(Until.findObject(selector), timeoutMs)) { "Missing UI node: $selector" }

    private fun offline(block: () -> Unit) {
        harness.assumeProductShellLane()
        val context = harness.context
        val wasAirplaneMode = Settings.Global.getInt(context.contentResolver, Settings.Global.AIRPLANE_MODE_ON, 0) == 1
        try {
            device.executeShellCommand("cmd connectivity airplane-mode enable")
            awaitOffline(context)
            block()
        } finally {
            if (!wasAirplaneMode) device.executeShellCommand("cmd connectivity airplane-mode disable")
        }
    }
}

private fun awaitOffline(context: Context) {
    val network = checkNotNull(context.getSystemService(ConnectivityManager::class.java))
    val deadline = SystemClock.uptimeMillis() + ADAPTIVE_INTERACTION_TIMEOUT_MS
    while (network.activeNetwork != null) {
        check(SystemClock.uptimeMillis() < deadline) { "network stayed up in airplane mode" }
        SystemClock.sleep(OFFLINE_POLL_MS)
    }
}

private const val SCREEN_HIT = "תרומות"
private const val PASUK_HIT = "במדבר טו כא"
private const val PAST_DEBOUNCE_MS = 700L
private const val OFFLINE_POLL_MS = 100L
