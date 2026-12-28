package com.tanah.daily929.dev

import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.provider.Settings
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import com.tanah.daily929.dev.moadim.MoadimCatalogue
import com.tanah.daily929.dev.moadim.MoadimRepository
import com.tanah.daily929.dev.moadim.Moed
import com.tanah.daily929.dev.network.ApiHttpResponse
import com.tanah.daily929.dev.network.GraphQLOperationClient
import com.tanah.daily929.dev.network.ReaderGraphQLService
import java.net.URI
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Exercises the catalogue through the product shell's Home tile. */
@RunWith(AndroidJUnit4::class)
class MoadimShellParityUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext
    private val device = UiDevice.getInstance(instrumentation)
    private val network = checkNotNull(context.getSystemService(ConnectivityManager::class.java))

    /** An offline first visit does not try to fetch or show a refresh error. */
    @Test
    fun homeEntryWithNoCacheShowsQuietEmptyStateInAirplaneMode() = withCatalogueApi { api ->
        setAirplaneMode(true)
        ActivityScenario.launch(MainActivity::class.java).use {
            device.openMoadimFromHome()
            val emptyState = moadimResource("MoadimEmptyLabel")
            assertNotNull(device.wait(Until.findObject(emptyState), ADAPTIVE_CONTENT_TIMEOUT_MS))
            assertFalse(device.hasObject(moadimResource("MoedName")))
            assertFalse(device.hasObject(By.text(REFRESH_FAILURE)))
            assertEquals(0, api.fetches.get())
        }
    }

    /** Reopening offline uses the last fetch; reconnect replaces it without recreating the activity. */
    @Test
    fun homeEntryReadsTheLastFetchOfflineAndRefreshesInPlaceOnReconnect() = withCatalogueApi { api ->
        setAirplaneMode(false)
        ActivityScenario.launch(MainActivity::class.java).use {
            device.openMoadimFromHome()
            device.awaitMoed(ORIGINAL_TITLE)
            assertEquals(1, api.fetches.get())
        }

        setAirplaneMode(true)
        api.title.set(EDITED_TITLE)
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            device.openMoadimFromHome()
            device.awaitMoed(ORIGINAL_TITLE)
            assertFalse(device.hasObject(By.text(EDITED_TITLE)))
            assertFalse(device.hasObject(By.text(REFRESH_FAILURE)))
            assertEquals(1, api.fetches.get())
            val originalActivity = checkNotNull(instrumentation.resumedActivity())

            setAirplaneMode(false)
            device.awaitMoed(EDITED_TITLE)
            assertTrue(device.wait(Until.gone(By.text(ORIGINAL_TITLE)), ADAPTIVE_CONTENT_TIMEOUT_MS))
            assertEquals(2, api.fetches.get())
            scenario.onActivity { assertSame(originalActivity, it) }
        }
    }

    private fun withCatalogueApi(test: (CatalogueApi) -> Unit) {
        val cache = context.filesDir.resolve("moadim_cache.json")
        val previousCache = cache.takeIf { it.isFile }?.readBytes()
        val previousService = MoadimRepository.serviceOverride
        val airplane = settingEnabled(Settings.Global.AIRPLANE_MODE_ON)
        val wifi = settingEnabled(Settings.Global.WIFI_ON)
        val data = settingEnabled("mobile_data")
        val api = CatalogueApi()
        try {
            if (cache.exists()) check(cache.delete())
            MoadimRepository.serviceOverride = api.service
            test(api)
        } finally {
            MoadimRepository.serviceOverride = previousService
            device.executeShellCommand("cmd connectivity airplane-mode ${airplane.command()}")
            device.setMoadimNetworkServices(wifi, data)
            if (previousCache == null) {
                if (cache.exists()) check(cache.delete())
            } else {
                cache.writeBytes(previousCache)
            }
        }
    }

    private fun settingEnabled(key: String) = Settings.Global.getInt(context.contentResolver, key, 0) != 0

    private fun setAirplaneMode(enabled: Boolean) {
        device.executeShellCommand("cmd connectivity airplane-mode ${enabled.command()}")
        device.setMoadimNetworkServices(wifi = !enabled, data = !enabled)
        assertTrue("Default network did not reach airplane-mode state $enabled", device.wait({
            val active = network.activeNetwork
            if (enabled) {
                active == null
            } else {
                val capabilities = network.getNetworkCapabilities(active)
                capabilities?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) == true
            }
        }, ADAPTIVE_CONTENT_TIMEOUT_MS))
    }
}

private class CatalogueApi {
    val title = AtomicReference(ORIGINAL_TITLE)
    val fetches = AtomicInteger()
    val service = ReaderGraphQLService(
        GraphQLOperationClient(URI("https://moadim-fixture.example/graphql"), transport = {
            fetches.incrementAndGet()
            val moed = Moed(1, "moadim-fixture", title.get(), annualOrder = 1, published = true)
            val payload = Json.encodeToString(MoadimCatalogue(listOf(moed)))
            ApiHttpResponse(200, """{"data":$payload}""".encodeToByteArray())
        }),
    )
}

private fun UiDevice.openMoadimFromHome() {
    val tile = moadimResource("HomeMoadim")
    val homeScroll = moadimResource(ID_HOME_SCROLL)
    val home = checkNotNull(wait(Until.findObject(homeScroll), ADAPTIVE_STARTUP_TIMEOUT_MS))
    val entry = findObject(tile) ?: home.scrollUntil(Direction.DOWN, Until.findObject(tile))
    checkNotNull(entry) { "Moadim tile was not reachable from Home" }.click()
}

private fun UiDevice.awaitMoed(title: String) {
    val moed = wait(Until.findObject(By.text(title)), ADAPTIVE_CONTENT_TIMEOUT_MS)
    assertNotNull("Expected catalogue title: $title", moed)
    assertTrue(hasObject(moadimResource("MoedName")))
}

private fun UiDevice.setMoadimNetworkServices(wifi: Boolean, data: Boolean) {
    executeShellCommand("svc wifi ${wifi.command()}")
    executeShellCommand("svc data ${data.command()}")
}

private fun Boolean.command() = if (this) "enable" else "disable"

private fun moadimResource(id: String) = By.res(ADAPTIVE_AUTOMATION_PACKAGE, id)

private const val ORIGINAL_TITLE = "מועד מקורי בבדיקת הקטלוג"
private const val EDITED_TITLE = "מועד ערוך בבדיקת הקטלוג"
private const val REFRESH_FAILURE = "לא הצלחנו לעדכן את רשימת המועדים"
