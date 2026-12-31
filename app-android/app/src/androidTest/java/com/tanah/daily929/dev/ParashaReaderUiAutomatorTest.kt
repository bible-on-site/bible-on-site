package com.tanah.daily929.dev

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.UiDevice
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
private const val NOACH_HEADING = "נח"
private const val PARASHA_LIST_ID = "ParashaListScreen"
private const val PARASHA_READER_ID = "ParashaReaderScreen"
private const val PREV_BUTTON_ID = "ParashaPrevButton"
private const val PICKER_BUTTON_ID = "UnitPickerButton"
private const val PICKER_ID = "ParashaPickerPopup"
private const val PICKER_UNIT_ID = "ParashaPickerUnitItem"
private const val HAFTARA_BUTTON_ID = "ParashaJumpHaftaraButton"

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
        assertFalse(resource(PREV_BUTTON_ID).isEnabled)

        device.swipeParashaScripture(towardNext = false)
        assertReader(BERESHIT_HEADING)
        device.swipeParashaScripture(towardNext = true)
        assertReader(NOACH_HEADING)
        device.swipeParashaScripture(towardNext = false)
        assertReader(BERESHIT_HEADING)

        resource("ParashaNextButton").click()
        assertReader(NOACH_HEADING)
        resource(PREV_BUTTON_ID).click()
        assertReader(BERESHIT_HEADING)
    }

    /** Stepping, swiping and picker navigation keep both reading chips selected. */
    @Test
    fun readingModesStayActiveAcrossParashaUnits() {
        await(parashaRow(BERESHIT_HEADING)).click()
        assertReader(BERESHIT_HEADING)
        val chipIds = listOf("ParashaShnayimMikraChip", "ParashaTikkunKorimChip")
        chipIds.forEach { resource(it).click() }

        device.swipeParashaScripture(towardNext = true)
        assertReader(NOACH_HEADING)
        chipIds.forEach { assertTrue("$it lost selection on swipe", resource(it).isSelectedParashaChip) }

        resource(PREV_BUTTON_ID).click()
        assertReader(BERESHIT_HEADING)
        chipIds.forEach { assertTrue("$it lost selection on previous", resource(it).isSelectedParashaChip) }

        resource(PICKER_BUTTON_ID).click()
        await(pickerOption(PICKER_UNIT_ID, NOACH_HEADING)).click()
        assertReader(NOACH_HEADING)
        chipIds.forEach { assertTrue("$it lost selection in picker", resource(it).isSelectedParashaChip) }
    }

    /** Stepping replaces the route so Back reaches the catalog at its previous offset. */
    @Test
    fun backFromAdjacentParashaRestoresCatalogOffset() {
        val firstRow = parashaRow(BERESHIT_HEADING)
        await(firstRow)
        val selected = parashaRow("שמות")
        // The grouped catalog keeps every sefer in one continuous list, so a
        // real scroll — not the retired section switch — moves the opening rows
        // off screen while שמות stays visible.
        val page = checkNotNull(device.findObject(By.scrollable(true)))
        var guard = 0
        while (device.hasObject(firstRow) && guard < 12) {
            page.scroll(Direction.DOWN, 0.3f)
            guard++
        }
        await(selected)
        device.awaitSettledScreen()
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
        resource(HAFTARA_BUTTON_ID).click()
        val haftaraHeading = By.textStartsWith("הפטרה - ")
        await(haftaraHeading)
        device.awaitSettledScreen()
        val offset = await(haftaraHeading).visibleBounds.top
        await(By.clickable(true).hasChild(By.text("פתח פרק"))).click()

        resource("PerekReaderSurface")
        device.pressBack()

        assertReader(BERESHIT_HEADING)
        assertEquals(offset, await(haftaraHeading).visibleBounds.top)
    }

    /** Direct selection replaces the reader route and preserves the catalog offset. */
    @Test
    fun pickerOpensNonadjacentUnitAndBackRestoresCatalogOffset() {
        await(By.text("שמות")).click()
        val catalogRow = parashaRow("שמות")
        await(catalogRow)
        device.awaitSettledScreen()
        val offset = await(catalogRow).visibleBounds.top
        await(catalogRow).click()
        assertReader("שמות")

        resource(PICKER_BUTTON_ID).click()
        resource(PICKER_ID)
        await(pickerOption("ParashaPickerSeferItem", BERESHIT_HEADING)).click()
        await(pickerOption(PICKER_UNIT_ID, BERESHIT_HEADING)).click()
        assertReader(BERESHIT_HEADING)

        device.pressBack()
        resource(PARASHA_LIST_ID)
        assertEquals(offset, await(catalogRow).visibleBounds.top)
    }

    /** System Back and Cancel close only the picker, without moving the reading position. */
    @Test
    fun dismissingPickerLeavesCurrentUnitAndReaderOffsetUnchanged() {
        await(parashaRow(BERESHIT_HEADING)).click()
        assertReader(BERESHIT_HEADING)
        resource(HAFTARA_BUTTON_ID).click()
        val haftaraHeading = By.textStartsWith("הפטרה - ")
        await(haftaraHeading)
        device.awaitSettledScreen()
        val offset = await(haftaraHeading).visibleBounds.top

        resource(PICKER_BUTTON_ID).click()
        resource(PICKER_ID)
        await(pickerOption("ParashaPickerSeferItem", "שמות")).click()
        await(pickerOption(PICKER_UNIT_ID, "שמות"))
        device.pressBack()

        assertReader(BERESHIT_HEADING)
        assertEquals(offset, await(haftaraHeading).visibleBounds.top)
        resource(PICKER_BUTTON_ID).click()
        resource("ParashaPickerCancel").click()
        assertReader(BERESHIT_HEADING)
        assertFalse(device.hasObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, PICKER_ID)))
    }

    private fun assertReader(heading: String) {
        await(By.res(ADAPTIVE_AUTOMATION_PACKAGE, PARASHA_READER_ID).desc("פרשת $heading"))
        resource(HAFTARA_BUTTON_ID)
    }

    private fun resource(name: String): UiObject2 = await(By.res(ADAPTIVE_AUTOMATION_PACKAGE, name))

    private fun await(selector: BySelector): UiObject2 =
        checkNotNull(device.wait(Until.findObject(selector), ADAPTIVE_CONTENT_TIMEOUT_MS)) { "Missing $selector" }
}

private fun UiDevice.swipeParashaScripture(towardNext: Boolean) {
    val screen = findObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, PARASHA_READER_ID)).visibleBounds
    val chips = findObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, "ParashaReadingModesRow")).visibleBounds
    val left = screen.left + screen.width() / 5
    val right = screen.right - screen.width() / 5
    val y = (chips.bottom + screen.bottom) / 2
    val (start, end) = if (towardNext) left to right else right to left
    assertTrue(swipe(start, y, end, y, 20))
}

private val UiObject2.isSelectedParashaChip: Boolean get() = isSelected || isChecked

private fun UiDevice.awaitSettledScreen() {
    val stable = waitForStableInActiveWindow(requireStableScreenshot = false)
    assertFalse("Parasha scroll did not settle", stable.isTimeout)
    waitForIdle()
}

private fun parashaRow(heading: String): BySelector =
    By.res(ADAPTIVE_AUTOMATION_PACKAGE, "ParashaRow").hasDescendant(By.text(heading))

private fun pickerOption(id: String, label: String): BySelector =
    By.res(ADAPTIVE_AUTOMATION_PACKAGE, id).hasDescendant(By.text(label))
