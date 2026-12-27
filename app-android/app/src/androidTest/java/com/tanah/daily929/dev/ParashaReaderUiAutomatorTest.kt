package com.tanah.daily929.dev

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.UiScrollable
import androidx.test.uiautomator.UiSelector
import androidx.test.uiautomator.Until
import androidx.test.uiautomator.waitForStableInActiveWindow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

private const val BERESHIT_HEADING = "בראשית"
private const val PARASHA_LIST_ID = "ParashaListScreen"
private const val PARASHA_READER_ID = "ParashaReaderScreen"

/** Exercises shared division navigation in the product shell. */
@RunWith(AndroidJUnit4::class)
class ParashaReaderUiAutomatorTest {
    private val harness = AdaptiveDeviceHarness(InstrumentationRegistry.getInstrumentation())
    private val device = harness.device

    /** Opens the Parasha catalog through Home before each test. */
    @Before
    fun openParashaCatalog() {
        harness.assumeProductShellLane()
        harness.launchHome()
        val home = UiScrollable(UiSelector().resourceId("$ADAPTIVE_AUTOMATION_PACKAGE:id/HomeScrollView"))
        assertTrue(home.scrollIntoView(UiSelector().resourceId("$ADAPTIVE_AUTOMATION_PACKAGE:id/HomeParasha")))
        resource("HomeParasha").click()
        resource(PARASHA_LIST_ID)
    }

    /** Buttons and RTL swipes step one unit and stop at the edge. */
    @Test
    fun buttonsAndRtlSwipesStepOneParashaWithoutWrapping() {
        await(parashaRow(BERESHIT_HEADING)).click()
        assertReader(BERESHIT_HEADING)
        assertFalse(resource("ParashaPrevButton").isEnabled)

        swipeScripture(towardNext = false)
        assertReader(BERESHIT_HEADING)
        swipeScripture(towardNext = true)
        assertReader("נח")
        swipeScripture(towardNext = false)
        assertReader(BERESHIT_HEADING)

        resource("ParashaNextButton").click()
        assertReader("נח")
        resource("ParashaPrevButton").click()
        assertReader(BERESHIT_HEADING)
    }

    /** Stepping replaces the route so Back reaches the catalog at its previous offset. */
    @Test
    fun backFromAdjacentParashaRestoresCatalogOffset() {
        val firstRow = parashaRow(BERESHIT_HEADING)
        await(firstRow)
        await(By.text("שמות")).click()
        val selected = parashaRow("שמות")
        await(selected)
        awaitSettledScreen()
        val row = await(selected)
        val offset = row.visibleBounds.top
        assertFalse(device.hasObject(firstRow))
        row.click()
        assertReader("שמות")

        resource("ParashaNextButton").click()
        assertReader("וארא")
        device.pressBack()

        resource(PARASHA_LIST_ID)
        val restored = await(selected)
        assertFalse(device.hasObject(firstRow))
        assertEquals(offset, restored.visibleBounds.top)
    }

    /** Opening a perek from the Haftarah preserves the scrolled reader position on Back. */
    @Test
    fun backFromPerekRestoresParashaReaderOffset() {
        await(parashaRow(BERESHIT_HEADING)).click()
        assertReader(BERESHIT_HEADING)
        resource("ParashaJumpHaftaraButton").click()
        val haftaraHeading = By.textStartsWith("הפטרה - ")
        await(haftaraHeading)
        awaitSettledScreen()
        val offset = await(haftaraHeading).visibleBounds.top
        await(By.clickable(true).hasChild(By.text("פתח פרק"))).click()

        resource("PerekReaderSurface")
        device.pressBack()

        assertReader(BERESHIT_HEADING)
        assertEquals(offset, await(haftaraHeading).visibleBounds.top)
    }

    private fun assertReader(heading: String) {
        await(By.res(ADAPTIVE_AUTOMATION_PACKAGE, PARASHA_READER_ID).desc("פרשת $heading"))
        resource("ParashaJumpHaftaraButton")
    }

    private fun swipeScripture(towardNext: Boolean) {
        val screen = resource(PARASHA_READER_ID).visibleBounds
        val chips = resource("ParashaHaftaraCustomRow").visibleBounds
        val left = screen.left + screen.width() / 5
        val right = screen.right - screen.width() / 5
        val y = (chips.bottom + screen.bottom) / 2
        val (start, end) = if (towardNext) left to right else right to left
        assertTrue(device.swipe(start, y, end, y, 20))
    }

    private fun resource(name: String): UiObject2 = await(By.res(ADAPTIVE_AUTOMATION_PACKAGE, name))

    private fun awaitSettledScreen() {
        val stable = device.waitForStableInActiveWindow(requireStableScreenshot = false)
        assertFalse("Parasha scroll did not settle", stable.isTimeout)
        device.waitForIdle()
    }

    private fun parashaRow(heading: String): BySelector =
        By.res(ADAPTIVE_AUTOMATION_PACKAGE, "ParashaListItem").hasDescendant(By.text(heading))

    private fun await(selector: BySelector): UiObject2 =
        checkNotNull(device.wait(Until.findObject(selector), ADAPTIVE_CONTENT_TIMEOUT_MS)) { "Missing $selector" }
}
