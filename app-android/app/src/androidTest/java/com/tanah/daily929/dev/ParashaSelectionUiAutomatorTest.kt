package com.tanah.daily929.dev

import android.content.ClipboardManager
import android.content.Context
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.UiScrollable
import androidx.test.uiautomator.UiSelector
import androidx.test.uiautomator.Until
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

private const val ROW_ID = "ParashaPasukRow"
private const val HAFTARA_CHIP = "הפטרה"
private const val HAFTARA_ROW_INDEX = 2
private val SCOPED_ANCHOR_PATTERN = java.util.regex.Pattern.compile("""(?s).*#pasuk-\d+-\d+-haftara-\S+.*""")
private const val BAR_ID = "ParashaSelectionBar"
private const val COUNT_ID = "ParashaSelectionCount"

/** Selects, copies and shares pesukim in the parasha reader. */
@RunWith(AndroidJUnit4::class)
class ParashaSelectionUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val harness = AdaptiveDeviceHarness(instrumentation)
    private val device = harness.device

    /** Opens the first parasha before each test. */
    @Before
    fun openBereshit() {
        harness.assumeProductShellLane()
        harness.launchHome()
        val home = UiScrollable(UiSelector().resourceId("$ADAPTIVE_AUTOMATION_PACKAGE:id/HomeScrollView"))
        assertTrue(home.scrollIntoView(UiSelector().resourceId("$ADAPTIVE_AUTOMATION_PACKAGE:id/HomeParasha")))
        resource("HomeParasha").click()
        await(By.res(ADAPTIVE_AUTOMATION_PACKAGE, "ParashaRow").hasDescendant(By.text("בראשית"))).click()
        resource("ParashaReaderScreen")
    }

    /** Long press starts a selection, taps extend it and Back clears it without leaving the reader. */
    @Test
    fun longPressSelectsAndBackClearsBeforeLeaving() {
        rows().first().longClick()
        awaitCount(1)
        rows()[1].click()
        awaitCount(2)

        device.pressBack()

        assertTrue(device.wait(Until.gone(By.res(ADAPTIVE_AUTOMATION_PACKAGE, BAR_ID)), ADAPTIVE_CONTENT_TIMEOUT_MS))
        resource("ParashaReaderScreen")
    }

    /** Copy writes the parasha title and the sourced pasuk, then ends the selection. */
    @Test
    fun copyWritesTheSelectedPasukAndClearsTheSelection() {
        rows().first().longClick()
        resource("ParashaSelectionCopyButton").click()
        assertTrue(device.wait(Until.gone(By.res(ADAPTIVE_AUTOMATION_PACKAGE, BAR_ID)), ADAPTIVE_CONTENT_TIMEOUT_MS))

        var copied = ""
        instrumentation.runOnMainSync {
            val clipboard = instrumentation.targetContext.getSystemService(Context.CLIPBOARD_SERVICE)
            copied = (clipboard as ClipboardManager).primaryClip?.getItemAt(0)?.text?.toString().orEmpty()
        }
        assertTrue(copied, copied.startsWith("פרשת בראשית\n\nבראשית א א. "))
    }

    /** A selection anchored in the Haftarah shares a scoped link into the jump target. */
    @Test
    fun haftarahSelectionSharesTheScopedAnchorLink() {
        await(By.text(HAFTARA_CHIP)).click()
        resource(ROW_ID)
        device.waitForIdle()
        val row = rows()[HAFTARA_ROW_INDEX]
        row.longClick()
        awaitCount(1)

        resource("ParashaSelectionShareButton").click()
        await(By.text(SCOPED_ANCHOR_PATTERN))
        device.pressBack()

        awaitCount(1)
    }

    /** Share opens the system sheet and keeps the selection behind it. */
    @Test
    fun shareOpensTheSystemSheet() {
        rows().first().longClick()
        resource("ParashaSelectionShareButton").click()
        await(By.textContains("פרשה"))
        device.pressBack()

        awaitCount(1)
    }

    private fun rows(): List<UiObject2> {
        resource(ROW_ID)
        return device.findObjects(By.res(ADAPTIVE_AUTOMATION_PACKAGE, ROW_ID))
    }

    private fun awaitCount(count: Int) {
        await(By.res(ADAPTIVE_AUTOMATION_PACKAGE, COUNT_ID).text("$count נבחרו"))
    }

    private fun resource(name: String): UiObject2 = await(By.res(ADAPTIVE_AUTOMATION_PACKAGE, name))

    private fun await(selector: BySelector): UiObject2 =
        checkNotNull(device.wait(Until.findObject(selector), ADAPTIVE_CONTENT_TIMEOUT_MS)) { "Missing $selector" }
}
