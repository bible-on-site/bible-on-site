package com.tanah.daily929.dev

import android.content.Intent
import android.view.KeyEvent
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import com.tanah.daily929.dev.search.ui.ResultLimitStep
import com.tanah.daily929.dev.search.ui.SearchAutomation
import com.tanah.daily929.dev.search.ui.SearchCopy
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Home search focus, result limit, and in-list result growth. */
@RunWith(AndroidJUnit4::class)
class SearchResultLimitUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val device = UiDevice.getInstance(instrumentation)

    /** Both buttons update the same open picker and propagate the choice to the options chip. */
    @Test
    fun updatesLimitWithoutReopeningSheet() {
        openHomeSearch()
        await(By.res(SearchAutomation.OPTIONS_TAB)).click()

        awaitLimit(10)
        step(ResultLimitStep.Increase, 15)
        step(ResultLimitStep.Increase, 20)
        for (limit in 15 downTo 5 step 5) step(ResultLimitStep.Decrease, limit)
        button(ResultLimitStep.Decrease, enabled = false)
        for (limit in 10..50 step 5) step(ResultLimitStep.Increase, limit)
        button(ResultLimitStep.Increase, enabled = false)
        step(ResultLimitStep.Decrease, 45)
        button(ResultLimitStep.Increase)

        await(By.res(SearchAutomation.SHEET_DISMISS)).click()
        await(By.res(SearchAutomation.OPTIONS_SUMMARY).text("45 תוצאות"))
    }

    /** The Home tap focuses search; loading more keeps the current list position and stops at exhaustion. */
    @Test
    fun growsResultsWithoutRefocusingOrLosingScrollPosition() {
        openHomeSearch()
        await(By.res(SearchAutomation.INPUT).focused(true))
        assertTrue(device.pressKeyCode(KeyEvent.KEYCODE_7))
        await(By.res(SearchAutomation.INPUT).text("7")).text = "ויאמר"
        await(By.res(SearchAutomation.STATUS).text(SearchCopy.resultsCount(10)))
        device.pressBack()
        device.waitForIdle()

        val more = By.res(SearchAutomation.LOAD_MORE)
        val firstLoadMore = checkNotNull(scrollToLoadMore(more))
        val title = By.res(SearchAutomation.RESULT_TITLE)
        val anchor = await(title).text
        firstLoadMore.click()
        await(By.res(SearchAutomation.STATUS).text(SearchCopy.resultsCount(20)))
        await(By.res(SearchAutomation.RESULT_TITLE).text(anchor))

        for (count in 30..50 step 10) {
            checkNotNull(scrollToLoadMore(more)).click()
            await(By.res(SearchAutomation.STATUS).text(SearchCopy.resultsCount(count)))
        }
        assertTrue("Load more should be absent after reaching the cap", scrollToLoadMore(more) == null)
        await(By.res(SearchAutomation.INPUT).text("ויאמר"))

        await(By.res(SearchAutomation.INPUT)).text = "zzzzqqqqxxxx"
        await(By.res(SearchAutomation.STATUS).text(SearchCopy.NO_RESULTS))
        assertFalse(device.hasObject(more))
    }

    private fun scrollToLoadMore(selector: BySelector): UiObject2? {
        val results = By.res(SearchAutomation.RESULTS)
        val titles = By.res(SearchAutomation.RESULT_TITLE)
        repeat(MAX_SCROLLS) {
            val list = await(results)
            val bounds = list.visibleBounds
            device.findObject(selector)?.takeIf { bounds.contains(it.visibleBounds) }?.let { return it }
            val before = list.findObjects(titles).map { it.text to it.visibleBounds }
            val x = bounds.centerX()
            assertTrue(device.swipe(x, bounds.bottom - bounds.height() / 10, x, bounds.top + bounds.height() / 10, 60))
            device.waitForIdle()
            val after = await(results).findObjects(titles).map { it.text to it.visibleBounds }
            if (after == before) return device.findObject(selector)
        }
        error("Did not reach the end of the result list")
    }

    private fun openHomeSearch() {
        val context = instrumentation.targetContext
        val launch = checkNotNull(context.packageManager.getLaunchIntentForPackage(context.packageName))
        context.startActivity(launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
        await(By.res("com.tanah.daily929", "HomeGlobalSearch")).click()
    }

    private fun step(direction: ResultLimitStep, expected: Int) {
        button(direction).click()
        awaitLimit(expected)
    }

    private fun button(direction: ResultLimitStep, enabled: Boolean = true): UiObject2 =
        await(By.clickable(true).enabled(enabled).hasDescendant(By.desc(direction.description)))

    private fun awaitLimit(expected: Int) {
        await(By.res(SearchAutomation.LIMIT_PICKER).hasDescendant(By.text(expected.toString())))
    }

    private fun await(selector: BySelector): UiObject2 =
        checkNotNull(device.wait(Until.findObject(selector), WAIT_MS)) { "Missing UI node: $selector" }

    private companion object {
        const val WAIT_MS = 10_000L
        const val MAX_SCROLLS = 30
    }
}
