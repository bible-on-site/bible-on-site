package com.tanah.daily929.dev

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.UiScrollable
import androidx.test.uiautomator.UiSelector
import androidx.test.uiautomator.Until
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

private const val BERESHIT_HEADING = "בראשית"
private const val NOACH_HEADING = "נח"
private const val NOACH_START_ROW_ID = "TiqqunRow-6-31"
private const val NOACH_NEXT_COLUMN_ROW_ID = "TiqqunRow-7-31"
private const val POINTED_VIEW_LABEL = "ניקוד וטעמים"
private const val FIRST_COLUMN_DESCRIPTION = "עמוד א."
private const val PARASHA_LIST_ID = "ParashaListScreen"
private const val PARASHA_READER_ID = "ParashaReaderScreen"
private const val PARASHA_SCROLL_CHIP_ID = "ParashaScrollChip"
private const val TIQQUN_TOOLBAR_ID = "TiqqunToolbar"
private const val TIQQUN_PARCHMENT_ID = "TiqqunParchment"
private const val TIQQUN_ROLLERS_CHIP_ID = "TiqqunCasingRollersChip"
private const val TIQQUN_TIK_CHIP_ID = "TiqqunCasingTikChip"

/** Opens the Torah-scroll reader in each supported casing on the product shell. */
@RunWith(AndroidJUnit4::class)
class TiqqunCasingUiAutomatorTest {
    private val harness = AdaptiveDeviceHarness(InstrumentationRegistry.getInstrumentation())
    private val device = harness.device

    /** Opens the Parasha catalog through Home before each test. */
    @Before
    fun openParashaCatalog() {
        harness.assumeProductShellLane()
        harness.launchHome()
        val home = UiScrollable(UiSelector().resourceId(automationResourceId("HomeScrollView")))
        assertTrue(home.scrollIntoView(UiSelector().resourceId(automationResourceId("HomeParasha"))))
        resource("HomeParasha").click()
        resource(PARASHA_LIST_ID)
    }

    /** Bereshit renders as a scroll first between bare rollers, then inside a tik. */
    @Test
    fun scrollModeOpensParashaInRollersAndTikCasings() {
        await(parashaRow(BERESHIT_HEADING)).click()
        await(By.res(ADAPTIVE_AUTOMATION_PACKAGE, PARASHA_READER_ID).desc("פרשת $BERESHIT_HEADING"))
        val scrollChip = resource(PARASHA_SCROLL_CHIP_ID)
        if (!scrollChip.isSelectedChip) scrollChip.click()
        resource(TIQQUN_TOOLBAR_ID)

        openInCasing(TIQQUN_ROLLERS_CHIP_ID)
        openInCasing(TIQQUN_TIK_CHIP_ID)
    }

    /** Noach opens at its first row; presses peek and return without losing that physical row. */
    @Test
    fun noachStartRowPeeksAndReturnsInPlace() {
        await(parashaRow(NOACH_HEADING)).click()
        await(By.res(ADAPTIVE_AUTOMATION_PACKAGE, PARASHA_READER_ID).desc("פרשת $NOACH_HEADING"))
        val scrollChip = resource(PARASHA_SCROLL_CHIP_ID)
        if (!scrollChip.isSelectedChip) scrollChip.click()
        resource(TIQQUN_TOOLBAR_ID)

        val startRow = awaitRowDescription(NOACH_START_ROW_ID, pointed = false)
        assertTrue("Noach start row is not visible when the reading opens", startRow.visibleBounds.height() > 0)
        val top = startRow.visibleBounds.top
        assertTrue(startRow.contentDescription.orEmpty().contains("אלה"))

        turnToNextColumn()
        val row = awaitRowDescription(NOACH_NEXT_COLUMN_ROW_ID, pointed = false)
        assertEquals(top, row.visibleBounds.top)
        val written = row.contentDescription.orEmpty()
        assertFalse(hasNiqqud(written))

        row.click()
        val peeked = awaitRowDescription(NOACH_NEXT_COLUMN_ROW_ID, pointed = true)
        assertEquals(top, peeked.visibleBounds.top)
        assertTrue(peeked.visibleBounds.height() > 0)

        peeked.click()
        val restored = awaitRowDescription(NOACH_NEXT_COLUMN_ROW_ID, pointed = false)
        assertEquals(top, restored.visibleBounds.top)
        assertEquals(written, restored.contentDescription.orEmpty())

        clickToolbarLabel(POINTED_VIEW_LABEL)
        val pointed = awaitRowDescription(NOACH_NEXT_COLUMN_ROW_ID, pointed = true)
        assertTrue("Noach row disappeared after changing the view", pointed.visibleBounds.height() > 0)
        assertEquals(top, pointed.visibleBounds.top)

        pointed.click()
        val returned = awaitRowDescription(NOACH_NEXT_COLUMN_ROW_ID, pointed = false)
        assertEquals(top, returned.visibleBounds.top)
        assertEquals(written, returned.contentDescription.orEmpty())
    }

    /** The next roller sits at the physical left in the RTL scroll; page width fills a phone viewport. */
    private fun turnToNextColumn() {
        val parchment = resource(TIQQUN_PARCHMENT_ID)
        val bounds = parchment.visibleBounds
        assertTrue("next roller was not clickable", device.click(bounds.left / 2, bounds.centerY()))
        assertTrue(
            "the next physical column did not open",
            device.wait({
                val next = device.findObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, NOACH_NEXT_COLUMN_ROW_ID))
                val previous = device.findObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, NOACH_START_ROW_ID))
                next != null && next.visibleBounds.width() > device.displayWidth / 2 &&
                    (previous == null || previous.visibleBounds.width() == 0)
            }, ADAPTIVE_INTERACTION_TIMEOUT_MS),
        )
    }

    private fun awaitRowDescription(rowId: String, pointed: Boolean): UiObject2 {
        assertTrue(
            "$rowId did not become ${if (pointed) "pointed" else "written"}",
            device.wait({
                device.findObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, rowId))
                    ?.takeIf { it.visibleBounds.width() > 0 && it.visibleBounds.height() > 0 }
                    ?.contentDescription
                    ?.let(::hasNiqqud) == pointed
            }, ADAPTIVE_INTERACTION_TIMEOUT_MS),
        )
        return resource(rowId)
    }

    private fun clickToolbarLabel(label: String) {
        resource(TIQQUN_TOOLBAR_ID)
        val toolbar = UiScrollable(UiSelector().resourceId(automationResourceId(TIQQUN_TOOLBAR_ID)))
        toolbar.setAsHorizontalList()
        assertTrue("$label did not scroll into view", toolbar.scrollIntoView(UiSelector().text(label)))
        checkNotNull(device.findObject(By.text(label))) { "Missing $label" }.click()
    }

    private fun openInCasing(chipId: String) {
        clickCasingChip(chipId)
        assertTrue(
            "$chipId did not become selected",
            device.wait({
                device.findObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, chipId))?.isSelectedChip == true
            }, ADAPTIVE_INTERACTION_TIMEOUT_MS),
        )
        val parchment = resource(TIQQUN_PARCHMENT_ID)
        assertTrue("Tiqqun parchment has no visible height", parchment.visibleBounds.height() > 0)
        await(By.descContains(FIRST_COLUMN_DESCRIPTION))
    }

    private fun clickCasingChip(chipId: String) {
        resource(TIQQUN_TOOLBAR_ID)
        val toolbar = UiScrollable(UiSelector().resourceId(automationResourceId(TIQQUN_TOOLBAR_ID)))
        toolbar.setAsHorizontalList()
        assertTrue(
            "$chipId did not scroll into view",
            toolbar.scrollIntoView(UiSelector().resourceId(automationResourceId(chipId))),
        )
        resource(chipId).click()
    }

    private fun resource(name: String): UiObject2 = await(By.res(ADAPTIVE_AUTOMATION_PACKAGE, name))

    private fun await(selector: BySelector): UiObject2 =
        checkNotNull(device.wait(Until.findObject(selector), ADAPTIVE_CONTENT_TIMEOUT_MS)) { "Missing $selector" }
}

private val UiObject2.isSelectedChip: Boolean get() = isSelected || isChecked

private fun hasNiqqud(text: String): Boolean = text.any { it in '\u0591'..'\u05C7' }

private fun parashaRow(heading: String): BySelector =
    By.res(ADAPTIVE_AUTOMATION_PACKAGE, "ParashaRow").hasDescendant(By.text(heading))

private fun automationResourceId(name: String): String = "$ADAPTIVE_AUTOMATION_PACKAGE:id/$name"
