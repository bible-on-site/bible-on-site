package com.tanah.daily929.dev

import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import androidx.test.uiautomator.waitForStableInActiveWindow
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.shell.ProductShellActivity
import com.tanah.daily929.dev.shell.theme.BibleOnSiteTheme
import com.tanah.daily929.dev.tanahpedia.PediaCategoryBrowsing
import com.tanah.daily929.dev.tanahpedia.PediaNavigationActions
import com.tanah.daily929.dev.tanahpedia.PediaSearchVisibility
import com.tanah.daily929.dev.tanahpedia.TanahpediaCategoryScreen
import com.tanah.daily929.dev.tanahpedia.TanahpediaLandingScreen
import com.tanah.daily929.dev.tanahpedia.TanahpediaRepository
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Exercises the Tanahpedia category list in the native product-shell host. */
@RunWith(AndroidJUnit4::class)
class TanahpediaCategoryPagingUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val harness = AdaptiveDeviceHarness(instrumentation)
    private val device = harness.device

    /** A short final page appends only the entity with a new ID. */
    @Test
    fun loadsTheFinalPageWithoutRenderingTheOverlappingEntity() {
        val fixture = TanahpediaCategoryPagingFixture()
        openEvents(fixture.repository)
        awaitText("אירוע 1")
        scrollTo(button(LOAD_MORE)).click()

        assertFinalPage()
        assertEquals(listOf(0, TanahpediaRepository.PAGE_SIZE), fixture.offsets.toList())
    }

    /** A failed page retains visible rows and retries the same request. */
    @Test
    fun retriesTheSameOffsetAfterAnErrorWithoutLosingTheFirstPage() {
        val fixture = TanahpediaCategoryPagingFixture(failSecondPageOnce = true)
        openEvents(fixture.repository)
        awaitText("אירוע 1")
        scrollTo(button(LOAD_MORE)).click()
        assertTrue("Load more remained visible; requests: ${fixture.offsets}",
            device.wait(Until.gone(button(LOAD_MORE)), WAIT_MS) == true)
        assertEquals(listOf(0, TanahpediaRepository.PAGE_SIZE), fixture.offsets.toList())
        val retry = scrollTo(button(RETRY))
        awaitText(TanahpediaCategoryPagingFixture.LAST_FIRST_PAGE_ENTITY)
        retry.click()

        assertFinalPage()
        val pageSize = TanahpediaRepository.PAGE_SIZE
        assertEquals(listOf(0, pageSize, pageSize), fixture.offsets.toList())
    }

    /** A successful empty page shows the empty state without a paging control. */
    @Test
    fun emptyCategoryDoesNotOfferAnotherPage() {
        val fixture = TanahpediaCategoryPagingFixture(empty = true)
        openEvents(fixture.repository)
        awaitText("אין ערכים להצגה")

        assertFalse(device.hasObject(By.text(LOAD_MORE)))
        assertFalse(device.hasObject(By.text(RETRY)))
        assertEquals(listOf(0), fixture.offsets.toList())
    }

    private fun openEvents(repository: TanahpediaRepository) {
        harness.assumeProductShellLane()
        harness.launchHome()
        val activity = checkNotNull(instrumentation.resumedActivity()) as ProductShellActivity
        instrumentation.runOnMainSync {
            activity.setContent {
                BibleOnSiteTheme {
                    var category by remember { mutableStateOf<PediaCategoryBrowsing?>(null) }
                    Box(Modifier.fillMaxSize().safeDrawingPadding()) {
                        val browsing = category
                        if (browsing == null) {
                            TanahpediaLandingScreen(
                                repository = repository,
                                back = {},
                                openEntry = {},
                                openCategory = {
                                    val route = ShellRoute.TanahpediaCategory(it.entityType, it.sub)
                                    category = PediaCategoryBrowsing(route)
                                },
                                modifier = Modifier.fillMaxSize(),
                                searchOpen = false,
                                showSearch = {},
                            )
                        } else {
                            TanahpediaCategoryScreen(
                                browsing = browsing,
                                repository = repository,
                                navigation = PediaNavigationActions({ category = null }, {}, {}),
                                search = PediaSearchVisibility(false) {},
                                modifier = Modifier.fillMaxSize(),
                            )
                        }
                    }
                }
            }
        }
        await(button("אירועים")).click()
    }

    private fun assertFinalPage() {
        scrollTo(By.text(TanahpediaCategoryPagingFixture.FINAL_ENTITY))
        awaitText(TanahpediaCategoryPagingFixture.LAST_FIRST_PAGE_ENTITY)
        device.waitForIdle()
        assertFalse(device.hasObject(By.text(TanahpediaCategoryPagingFixture.OVERLAP_ALIAS)))
        assertFalse(device.hasObject(By.text(LOAD_MORE)))
        assertFalse(device.hasObject(By.text(RETRY)))
    }

    private fun scrollTo(selector: BySelector): UiObject2 {
        val list = await(By.scrollable(true))
        val bounds = list.visibleBounds
        val margin = bounds.height() / SWIPE_MARGIN_DIVISOR
        repeat(MAX_PAGE_SCROLLS) {
            device.findObject(selector)?.let { return it }
            device.swipe(bounds.centerX(), bounds.bottom - margin, bounds.centerX(), bounds.top + margin, SWIPE_STEPS)
            val stable = device.waitForStableInActiveWindow(requireStableScreenshot = false)
            assertFalse("Tanahpedia category list did not settle after scrolling", stable.isTimeout)
        }
        return await(selector)
    }

    private fun awaitText(text: String): UiObject2 = await(By.text(text))

    private fun button(text: String): BySelector = By.clickable(true).hasDescendant(By.text(text))

    private fun await(selector: BySelector): UiObject2 =
        checkNotNull(device.wait(Until.findObject(selector), WAIT_MS)) { "Missing UI node: $selector" }

    private companion object {
        const val LOAD_MORE = "טענו עוד"
        const val RETRY = "נסו שוב"
        const val WAIT_MS = 10_000L
        const val MAX_PAGE_SCROLLS = 12
        const val SWIPE_MARGIN_DIVISOR = 8
        const val SWIPE_STEPS = 20
    }
}
