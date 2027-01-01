package com.tanah.daily929.dev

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

private const val BERESHIT_HEADING = "בראשית"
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

    private fun openInCasing(chipId: String) {
        clickCasingChip(chipId)
        assertTrue(
            "$chipId did not become selected",
            device.wait({
                device.findObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, chipId))?.isSelectedChip == true
            }, ADAPTIVE_INTERACTION_TIMEOUT_MS),
        )
        assertParchmentOpen()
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

    private fun assertParchmentOpen() {
        val parchment = resource(TIQQUN_PARCHMENT_ID)
        assertTrue("Tiqqun parchment has no visible height", parchment.visibleBounds.height() > 0)
        await(By.descContains(FIRST_COLUMN_DESCRIPTION))
    }

    private fun resource(name: String): UiObject2 = await(By.res(ADAPTIVE_AUTOMATION_PACKAGE, name))

    private fun await(selector: BySelector): UiObject2 =
        checkNotNull(device.wait(Until.findObject(selector), ADAPTIVE_CONTENT_TIMEOUT_MS)) { "Missing $selector" }
}

private val UiObject2.isSelectedChip: Boolean get() = isSelected || isChecked

private fun parashaRow(heading: String): BySelector =
    By.res(ADAPTIVE_AUTOMATION_PACKAGE, "ParashaRow").hasDescendant(By.text(heading))

private fun automationResourceId(name: String): String = "$ADAPTIVE_AUTOMATION_PACKAGE:id/$name"
