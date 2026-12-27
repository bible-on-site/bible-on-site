package com.tanah.daily929.dev

import android.content.Intent
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import com.tanah.daily929.dev.search.ui.ResultLimitStep
import com.tanah.daily929.dev.search.ui.SearchAutomation
import org.junit.Test
import org.junit.runner.RunWith

/** The result limit and stepper availability update inside the open search sheet. */
@RunWith(AndroidJUnit4::class)
class SearchResultLimitUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val device = UiDevice.getInstance(instrumentation)

    /** Both buttons update the same open picker and propagate the choice to the options chip. */
    @Test
    fun updatesLimitWithoutReopeningSheet() {
        val context = instrumentation.targetContext
        val launch = checkNotNull(context.packageManager.getLaunchIntentForPackage(context.packageName))
        context.startActivity(launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
        await(By.res("com.tanah.daily929", "HomeGlobalSearch")).click()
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
    }
}
