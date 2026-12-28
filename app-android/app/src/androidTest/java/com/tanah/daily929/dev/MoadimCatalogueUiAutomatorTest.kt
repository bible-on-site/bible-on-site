package com.tanah.daily929.dev

import androidx.activity.compose.setContent
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import com.tanah.daily929.dev.content.AndroidAtomicFileRename
import com.tanah.daily929.dev.moadim.MoadimCache
import com.tanah.daily929.dev.moadim.MoadimCatalogue
import com.tanah.daily929.dev.moadim.MoadimListScreen
import com.tanah.daily929.dev.moadim.MoadimRepository
import com.tanah.daily929.dev.moadim.Moed
import com.tanah.daily929.dev.shell.theme.BibleOnSiteTheme
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.UUID
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Exercises the catalogue's cache and live connectivity transitions on a device. */
@RunWith(AndroidJUnit4::class)
class MoadimCatalogueUiAutomatorTest {
    private val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())

    /** Returns the emulator to an online state for the next scenario. */
    @After
    fun restoreNetwork() = device.setCatalogueAirplaneMode(false)

    /** The persisted catalogue survives reopening the screen in airplane mode. */
    @Test
    fun offlineCatalogueShowsTheLastSuccessfulFetch() = withCatalogueFixture { fixture ->
        device.setCatalogueAirplaneMode(false)
        launchCatalogue(fixture.repository()).use {
            device.awaitCatalogueTitle(FIRST_TITLE)
        }
        device.setCatalogueAirplaneMode(true)
        launchCatalogue(fixture.repository()).use {
            device.awaitCatalogueTitle(FIRST_TITLE)
            device.awaitCatalogueRefresh(enabled = false)
            assertFalse(device.hasObject(By.text(FAILURE_TEXT)))
            assertEquals(1, fixture.fetches.get())
        }
    }

    /** An offline cache miss is an empty state, not a failed fetch. */
    @Test
    fun offlineWithoutCacheShowsEmptyWithoutAnError() = withCatalogueFixture { fixture ->
        device.setCatalogueAirplaneMode(true)
        launchCatalogue(fixture.repository()).use {
            assertNotNull(device.wait(Until.findObject(By.res(RESOURCE_PACKAGE, "MoadimEmptyLabel")), UI_TIMEOUT_MS))
            device.awaitCatalogueRefresh(enabled = false)
            assertFalse(device.hasObject(By.text(FAILURE_TEXT)))
            assertEquals(0, fixture.fetches.get())
        }
    }

    /** A recovered connection reloads a previously successful catalogue without restarting. */
    @Test
    fun reconnectRefreshesTheOpenCatalogueWithoutAPriorFailure() = withCatalogueFixture { fixture ->
        device.setCatalogueAirplaneMode(false)
        launchCatalogue(fixture.repository()).use { scenario ->
            device.awaitCatalogueTitle(FIRST_TITLE)
            device.awaitCatalogueRefresh(enabled = true)
            val original = InstrumentationRegistry.getInstrumentation().resumedActivity()
            assertNotNull(original)
            device.setCatalogueAirplaneMode(true)
            device.awaitCatalogueRefresh(enabled = false)
            assertFalse(device.hasObject(By.text(FAILURE_TEXT)))
            assertEquals(1, fixture.fetches.get())

            fixture.title.set(EDITED_TITLE)
            device.setCatalogueAirplaneMode(false)
            device.awaitCatalogueTitle(EDITED_TITLE)
            assertTrue(device.wait(Until.gone(By.text(FIRST_TITLE)), UI_TIMEOUT_MS))
            assertEquals(2, fixture.fetches.get())
            scenario.onActivity { assertSame(original, it) }
        }
    }
}

private fun launchCatalogue(repository: MoadimRepository): ActivityScenario<MainActivity> =
    ActivityScenario.launch(MainActivity::class.java).onActivity { activity ->
        activity.setContent {
            BibleOnSiteTheme {
                MoadimListScreen(repository, capsuleVisible = false, rememberLazyListState()) {}
            }
        }
    }

private fun UiDevice.awaitCatalogueTitle(title: String) {
    assertNotNull("Expected catalogue title: $title", wait(Until.findObject(By.text(title)), UI_TIMEOUT_MS))
    assertTrue(hasObject(By.res(RESOURCE_PACKAGE, "MoedName")))
}

private fun UiDevice.awaitCatalogueRefresh(enabled: Boolean) {
    val disabledButton = By.enabled(false).hasDescendant(By.text(REFRESH_TEXT))
    val refreshLabel = By.text(REFRESH_TEXT).enabled(enabled)
    val matched = wait({
        if (enabled) {
            hasObject(refreshLabel) && !hasObject(disabledButton)
        } else {
            hasObject(refreshLabel) || hasObject(disabledButton)
        }
    }, UI_TIMEOUT_MS)
    assertTrue("Expected refresh enabled=$enabled${if (matched) "" else catalogueHierarchy()}", matched)
}

private fun UiDevice.catalogueHierarchy(): String =
    ByteArrayOutputStream().also(::dumpWindowHierarchy).toString()

private fun UiDevice.setCatalogueAirplaneMode(enabled: Boolean) {
    val airplaneMode = if (enabled) "enable" else "disable"
    executeShellCommand("cmd connectivity airplane-mode $airplaneMode")
    val network = if (enabled) "disable" else "enable"
    executeShellCommand("svc wifi $network")
    executeShellCommand("svc data $network")
}

private inline fun withCatalogueFixture(test: (CatalogueFixture) -> Unit) {
    val context = InstrumentationRegistry.getInstrumentation().targetContext
    val directory = context.cacheDir.resolve("moadim-ui-${UUID.randomUUID()}")
    check(directory.mkdir())
    try {
        test(CatalogueFixture(directory))
    } finally {
        directory.deleteRecursively()
    }
}

private class CatalogueFixture(private val directory: File) {
    val fetches = AtomicInteger()
    val title = AtomicReference(FIRST_TITLE)

    fun repository() = MoadimRepository(
        MoadimCache(directory, AndroidAtomicFileRename),
        {
            fetches.incrementAndGet()
            MoadimCatalogue(listOf(Moed(1, "מועד", title.get(), annualOrder = 1, published = true)))
        },
        { null },
    )
}

private const val RESOURCE_PACKAGE = "com.tanah.daily929"
private const val FIRST_TITLE = "מועד מקורי"
private const val EDITED_TITLE = "מועד מעודכן"
private const val REFRESH_TEXT = "רענון"
private const val FAILURE_TEXT = "לא הצלחנו לעדכן את רשימת המועדים"
private const val UI_TIMEOUT_MS = 15_000L
