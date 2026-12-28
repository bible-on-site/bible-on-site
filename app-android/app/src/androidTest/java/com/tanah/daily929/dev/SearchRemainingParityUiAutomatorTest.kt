package com.tanah.daily929.dev

import android.app.Instrumentation
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.view.View
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import androidx.test.uiautomator.waitForStableInActiveWindow
import com.tanah.daily929.dev.reader.perushim.AndroidPerushimEnvironment
import com.tanah.daily929.dev.reader.progress.ReadingProgressEngine
import com.tanah.daily929.dev.reader.ui.PerekPageContentView
import com.tanah.daily929.dev.reader.ui.PerekReaderController
import com.tanah.daily929.dev.search.SearchKindAvailability
import com.tanah.daily929.dev.search.ui.SearchAutomation
import com.tanah.daily929.dev.search.ui.SearchCopy
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import kotlin.math.abs

/** Exercises installed commentary and reader landing through the product shell. */
@RunWith(AndroidJUnit4::class)
class SearchRemainingParityUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val harness = AdaptiveDeviceHarness(instrumentation)
    private val device = harness.device

    /** AC-2 and AC-7: the same search resumes after install, and relevance ties favor older commentators. */
    @Test
    fun packInstallRestoresQueryAndRelevanceTiesRankOlderCommentatorsFirst() = harness.withSearchArticleApi {
        val environment = AndroidPerushimEnvironment(harness.context)
        try {
            environment.notesService.removeNotes()
            harness.openParitySearch()
            device.submitParityQuery("כלומר")
            device.awaitSearchNode(By.res(SearchAutomation.STATUS).text(SearchCopy.NO_RESULTS))
            device.awaitSearchNode(By.textContains(SearchKindAvailability.COMMENTARY_DOWNLOAD_HINT))
            device.settledSearchNode(By.res(SearchAutomation.DOWNLOAD_LINK)).click()
            device.awaitSearchNode(By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_REMOVE_PERUSHIM), ADAPTIVE_INSTALL_TIMEOUT_MS)
            device.settledSearchNode(By.res(ADAPTIVE_AUTOMATION_PACKAGE, "SettingsCategoryBack")).click()
            device.settledSearchNode(By.res(ADAPTIVE_AUTOMATION_PACKAGE, "SettingsOverview"))
            device.pressBack()

            device.awaitSearchNode(By.res(SearchAutomation.INPUT).text("כלומר"))
            val commentaryHit = By.res(SearchAutomation.RESULT_TITLE).textContains(" - ")
            device.awaitSearchNode(commentaryHit, ADAPTIVE_INSTALL_TIMEOUT_MS)
            assertFalse(device.hasObject(By.res(SearchAutomation.DOWNLOAD_LINK)))

            device.submitParityQuery("עשרים קרש")
            val early = device.settledSearchNode(By.res(SearchAutomation.RESULT_TITLE).textStartsWith("רש\"י - "))
            val late = By.res(SearchAutomation.RESULT_TITLE).textStartsWith("הכתב והקבלה - ")
            val visibleLate = device.findObject(late)
            if (visibleLate != null) {
                assertTrue(early.visibleBounds.top < visibleLate.visibleBounds.top)
            } else {
                val results = device.settledSearchNode(By.res(SearchAutomation.RESULTS))
                checkNotNull(results.scrollUntil(Direction.DOWN, Until.findObject(late))) {
                    "The late acharon was not below the earlier commentator"
                }
            }
        } finally {
            environment.notesService.removeNotes()
            environment.close()
        }
    }

    /** AC-4: landing verifies the unobstructed top, highlight, progress and Back to unchanged search results. */
    @Test
    fun pasukResultLandsHighlightsAndAnchorsProgressBeforeReturningToResults() = harness.withSearchArticleApi {
        harness.openParitySearch()
        device.submitParityQuery(SEARCH_PASUK_QUERY)
        val hit = By.res(SearchAutomation.RESULT_TITLE).text(SEARCH_PASUK_TITLE)
        device.settledSearchNode(hit).click()

        assertTrue(
            "Reader never settled with the pasuk highlighted at the readable top and anchored to progress",
            device.wait({ instrumentation.hasSearchLanding() }, ADAPTIVE_CONTENT_TIMEOUT_MS),
        )
        device.settleSearchLayout()
        device.pressBack()
        device.awaitSearchNode(By.res(SearchAutomation.INPUT).text(SEARCH_PASUK_QUERY))
        device.awaitSearchNode(hit)
    }
}

internal fun AdaptiveDeviceHarness.openParitySearch() {
    launchHome()
    device.settledSearchNode(By.res(ADAPTIVE_AUTOMATION_PACKAGE, "HomeGlobalSearch")).click()
}

internal fun UiDevice.submitParityQuery(query: String) {
    settledSearchNode(By.res(SearchAutomation.INPUT)).text = query
    pressEnter()
}

internal fun UiDevice.awaitSearchNode(
    selector: BySelector,
    timeout: Long = ADAPTIVE_CONTENT_TIMEOUT_MS,
): UiObject2 = checkNotNull(wait(Until.findObject(selector), timeout)) { "Missing UI node: $selector" }

internal fun UiDevice.settledSearchNode(selector: BySelector): UiObject2 {
    awaitSearchNode(selector)
    settleSearchLayout()
    return awaitSearchNode(selector)
}

internal fun UiDevice.settleSearchLayout() {
    assertFalse("Search layout did not settle", waitForStableInActiveWindow(requireStableScreenshot = false).isTimeout)
}

private fun Instrumentation.hasSearchLanding(): Boolean {
    val activity = resumedActivity() ?: return false
    var matches = false
    runOnMainSync {
        val surface = findReaderSurface(activity.window.decorView) ?: return@runOnMainSync
        val page = surface.carousel.currentPage() as? PerekPageContentView ?: return@runOnMainSync
        val row = page.findViewWithTag<View>(SEARCH_PASUK_NUMBER) ?: return@runOnMainSync
        val readableTop = maxOf(page.scrollView.screenY(), surface.topChrome.visibleBottom())
        val fill = surface.progressFill.createAccessibilityNodeInfo().rangeInfo?.current ?: return@runOnMainSync
        val payload = (surface.controller.loads.loadState(surface.displayedPerekId)
            as? PerekReaderController.LoadState.Loaded)?.payload ?: return@runOnMainSync
        val unit = ReadingProgressEngine.indexOfPasuk(payload.progressUnits, SEARCH_PASUK_NUMBER)
        val expected = ReadingProgressEngine.fraction(payload.progressUnits, payload.totalWords, unit, 0.0, false)
        val highlight = (row.background as? ColorDrawable)?.color ?: Color.TRANSPARENT
        matches = abs(row.screenY() - readableTop) <= 2 && Color.alpha(highlight) > 0 &&
            expected > 0 && abs(fill - expected) < 0.0001
    }
    return matches
}

private fun View.screenY(): Int = IntArray(2).also(::getLocationOnScreen)[1]

private fun View.visibleBottom(): Int = if (isShown) screenY() + height else 0

internal const val SEARCH_PASUK_QUERY = "תרומה"
internal const val SEARCH_PASUK_TITLE = "במדבר טו כא"
private const val SEARCH_PASUK_NUMBER = 21
