package com.tanah.daily929.dev

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.provider.Settings
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import androidx.test.uiautomator.waitForStableInActiveWindow
import com.tanah.daily929.dev.content.AndroidAtomicFileRename
import com.tanah.daily929.dev.moadim.MoadimCache
import com.tanah.daily929.dev.moadim.MoadimCatalogue
import com.tanah.daily929.dev.moadim.Moed
import com.tanah.daily929.dev.network.ApiHttpResponse
import com.tanah.daily929.dev.network.GetStarterOperation
import com.tanah.daily929.dev.network.GetStarterRevisionOperation
import com.tanah.daily929.dev.network.GraphQLOperationClient
import com.tanah.daily929.dev.network.ReaderGraphQLService
import com.tanah.daily929.dev.startup.StarterSnapshotCache
import com.tanah.daily929.dev.startup.StarterSnapshotRepository
import java.io.IOException
import java.net.URI
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Runs the product shell with on-disk startup caches and a deterministic starter response. */
@RunWith(AndroidJUnit4::class)
class OfflineStartupUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val device = UiDevice.getInstance(instrumentation)
    private val context = instrumentation.targetContext
    private val network = checkNotNull(context.getSystemService(ConnectivityManager::class.java))

    /** Both app surfaces are populated before the default network is restored. */
    @Test
    fun offlineColdStartUsesCachedArticleCountsAndMoadimCatalogue() = withOfflineStartup {
        ActivityScenario.launch(MainActivity::class.java).use {
            device.awaitArticleCount(CACHED_COUNT)
            val tile = startupResource("HomeMoadim")
            if (!device.hasObject(tile)) {
                val home = device.awaitSettled(startupResource(ID_HOME_SCROLL))
                assertNotNull("Moadim tile was not reachable", home.scrollUntil(Direction.DOWN, Until.findObject(tile)))
            }
            device.awaitSettled(tile).click()
            device.awaitSettled(By.text(CACHED_MOED))
            assertTrue(device.hasObject(startupResource("MoedName")))
            assertFalse(device.hasObject(startupResource("MoadimEmptyLabel")))
            assertNull(network.activeNetwork)
        }
    }

    /** The foreground network callback refreshes the existing home screen. */
    @Test
    fun reconnectUpdatesTheOpenHomeArticleCountWithoutRelaunch() = withOfflineStartup {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            device.awaitArticleCount(CACHED_COUNT)
            val original = checkNotNull(instrumentation.resumedActivity())
            device.setAirplaneMode(enabled = false)
            device.awaitArticleCount(FRESH_COUNT)
            scenario.onActivity { assertSame(original, it) }
        }
    }

    private fun withOfflineStartup(test: () -> Unit) {
        val airplane = Settings.Global.getInt(context.contentResolver, Settings.Global.AIRPLANE_MODE_ON, 0) == 1
        val wifi = Settings.Global.getInt(context.contentResolver, Settings.Global.WIFI_ON, 0) != 0
        val data = Settings.Global.getInt(context.contentResolver, "mobile_data", 0) != 0
        try {
            device.setAirplaneMode(enabled = true)
            assertTrue(
                "Default network did not disconnect",
                device.wait({ network.activeNetwork == null }, ADAPTIVE_CONTENT_TIMEOUT_MS),
            )
            context.withStartupCaches {
                MainActivity.articleServiceOverride = startupArticleService(network)
                test()
            }
        } finally {
            MainActivity.articleServiceOverride = null
            device.executeShellCommand("cmd connectivity airplane-mode ${if (airplane) "enable" else "disable"}")
            device.setNetworkServices(wifi, data)
        }
    }
}

private fun UiDevice.setAirplaneMode(enabled: Boolean) {
    executeShellCommand("cmd connectivity airplane-mode ${if (enabled) "enable" else "disable"}")
    setNetworkServices(wifi = !enabled, data = !enabled)
}

private fun UiDevice.setNetworkServices(wifi: Boolean, data: Boolean) {
    executeShellCommand("svc wifi ${if (wifi) "enable" else "disable"}")
    executeShellCommand("svc data ${if (data) "enable" else "disable"}")
}

private fun startupArticleService(network: ConnectivityManager): ReaderGraphQLService {
    val client = GraphQLOperationClient(URI("https://startup-fixture.example/graphql"), transport = { request ->
        val capabilities = network.getNetworkCapabilities(network.activeNetwork)
        if (capabilities?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) != true) {
            throw IOException("Startup fixture is offline")
        }
        val operation = Json.parseToJsonElement(request.body.decodeToString())
            .jsonObject.getValue("operationName").jsonPrimitive.content
        val payload = when (operation) {
            GetStarterRevisionOperation.OPERATION_NAME -> """{"starterRevision":"fresh"}"""
            GetStarterOperation.OPERATION_NAME ->
                Json.encodeToString(GetStarterOperation.ResponseData(startupSnapshot("fresh", FRESH_COUNT)))
            else -> error("Unexpected startup operation: $operation")
        }
        ApiHttpResponse(200, """{"data":$payload}""".encodeToByteArray())
    })
    return ReaderGraphQLService(client)
}

private fun Context.withStartupCaches(test: () -> Unit) {
    val previous = listOf(StarterSnapshotCache.CACHE_FILE_NAME, "moadim_cache.json")
        .map(filesDir::resolve)
        .associateWith { it.takeIf { file -> file.isFile }?.readBytes() }
    try {
        StarterSnapshotRepository.persist(filesDir, startupSnapshot("cached", CACHED_COUNT), AndroidAtomicFileRename)
        MoadimCache(filesDir, AndroidAtomicFileRename).write(
            MoadimCatalogue(listOf(Moed(1, "startup-cache", CACHED_MOED, annualOrder = 1, published = true))),
        )
        test()
    } finally {
        previous.forEach { (file, contents) ->
            if (contents == null) file.delete() else file.writeBytes(contents)
        }
    }
}

private fun startupSnapshot(revision: String, count: Int) = GetStarterOperation.StarterSnapshot(
    revision = revision,
    authors = emptyList(),
    articles = emptyList(),
    perekArticlesCounters = List(PEREK_COUNT) { count },
    articleHebrewDateOverrides = emptyList(),
    perekIllustrations = emptyList(),
)

private fun startupResource(id: String): BySelector = By.res(ADAPTIVE_AUTOMATION_PACKAGE, id)

private fun UiDevice.awaitArticleCount(count: Int) {
    awaitSettled(startupResource("HomeArticleCount").textStartsWith("$count "))
}

private fun UiDevice.awaitSettled(selector: BySelector): UiObject2 {
    assertNotNull("Missing $selector", wait(Until.findObject(selector), ADAPTIVE_STARTUP_TIMEOUT_MS))
    assertFalse(
        "Layout did not settle for $selector",
        waitForStableInActiveWindow(requireStableScreenshot = false).isTimeout,
    )
    return checkNotNull(findObject(selector)) { "$selector disappeared after layout settled" }
}

private const val PEREK_COUNT = 929
private const val CACHED_COUNT = 4
private const val FRESH_COUNT = 9
private const val CACHED_MOED = "מועד שמור בבדיקת הפעלה"
