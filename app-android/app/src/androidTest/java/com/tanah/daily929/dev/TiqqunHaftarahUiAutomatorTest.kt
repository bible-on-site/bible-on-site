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
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

private const val BERESHIT_HEADING = "בראשית"
private const val PARASHA_LIST_ID = "ParashaListScreen"
private const val PARASHA_READER_ID = "ParashaReaderScreen"
private const val PARASHA_SCROLL_CHIP_ID = "ParashaScrollChip"
private const val TIQQUN_TOOLBAR_ID = "TiqqunToolbar"
private const val TIQQUN_SCROLLS_ID = "TiqqunScrolls"
private const val HAFTARAH_VARIANTS_ID = "TiqqunHaftarahVariants"
private const val HAFTARAH_SEFARADI_CHIP_ID = "TiqqunHaftarahVariant-haftara-sefaradi"
private const val HAFTARAH_ASHKENAZI_CHIP_ID = "TiqqunHaftarahVariant-haftara-ashkenazi"
private const val HAFTARAH_ASHKENAZI_ROW_ID = "TiqqunHaftarahRow-haftara-ashkenazi-1-0"
private const val HAFTARAH_SEFARADI_COLUMN = "הפטרה ספרדים, עמוד א."
private const val HAFTARAH_ASHKENAZI_COLUMN = "הפטרה אשכנזים, עמוד א."
private const val VERTICAL_SCROLL_LIMIT = 10
private const val VERTICAL_SCROLL_STEPS = 18

/** Opens the Haftarah scroll in the Torah-scroll reader and switches its unmerged custom variants. */
@RunWith(AndroidJUnit4::class)
class TiqqunHaftarahUiAutomatorTest {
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

    /** The Haftarah opens on the first published custom and switches to another unmerged variant. */
    @Test
    fun haftarahScrollSwitchesBetweenUnmergedCustoms() {
        openBereshitTiqqun()

        scrollDownUntilVisible(HAFTARAH_VARIANTS_ID)
        resource(HAFTARAH_SEFARADI_CHIP_ID)
        await(By.descContains(HAFTARAH_SEFARADI_COLUMN))

        scrollVariantIntoView(HAFTARAH_ASHKENAZI_CHIP_ID).click()
        assertTrue(
            "the ashkenazi Haftarah variant did not become selected",
            device.wait({
                device.findObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, HAFTARAH_ASHKENAZI_CHIP_ID))
                    ?.isSelectedChip == true
            }, ADAPTIVE_INTERACTION_TIMEOUT_MS),
        )
        await(By.descContains(HAFTARAH_ASHKENAZI_COLUMN))
        val row = scrollDownUntilVisible(HAFTARAH_ASHKENAZI_ROW_ID)
        assertTrue("the ashkenazi Haftarah row has no spoken text", row.contentDescription.orEmpty().isNotEmpty())
    }

    private fun openBereshitTiqqun() {
        await(parashaRow(BERESHIT_HEADING)).click()
        await(By.res(ADAPTIVE_AUTOMATION_PACKAGE, PARASHA_READER_ID).desc("פרשת $BERESHIT_HEADING"))
        val scrollChip = resource(PARASHA_SCROLL_CHIP_ID)
        if (!scrollChip.isSelectedChip) scrollChip.click()
        resource(TIQQUN_TOOLBAR_ID)
    }

    /** Scrolls the stacked scrolls downward until [name] is usefully inside the viewport. */
    private fun scrollDownUntilVisible(name: String): UiObject2 {
        resource(TIQQUN_SCROLLS_ID)
        repeat(VERTICAL_SCROLL_LIMIT) {
            val target = device.findObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, name))
            if (target?.isUsefullyInsideViewport() == true) return target
            val x = device.displayWidth / 2
            assertTrue(
                "the stacked tiqqun scrolls did not scroll",
                device.swipe(x, device.displayHeight * 2 / 3, x, device.displayHeight / 2, VERTICAL_SCROLL_STEPS),
            )
            device.waitForIdle()
        }
        throw AssertionError("$name did not become visible")
    }

    private fun UiObject2.isUsefullyInsideViewport(): Boolean =
        visibleBounds.width() > 0 &&
            visibleBounds.height() > 0 &&
            visibleBounds.centerY() < device.displayHeight * 3 / 4

    private fun scrollVariantIntoView(name: String): UiObject2 {
        val variants = UiScrollable(UiSelector().resourceId(automationResourceId(HAFTARAH_VARIANTS_ID)))
        variants.setAsHorizontalList()
        assertTrue(
            "$name did not scroll into view",
            variants.scrollIntoView(UiSelector().resourceId(automationResourceId(name))),
        )
        return resource(name)
    }

    private fun resource(name: String): UiObject2 = await(By.res(ADAPTIVE_AUTOMATION_PACKAGE, name))

    private fun await(selector: BySelector): UiObject2 =
        checkNotNull(device.wait(Until.findObject(selector), ADAPTIVE_CONTENT_TIMEOUT_MS)) { "Missing $selector" }
}

private val UiObject2.isSelectedChip: Boolean get() = isSelected || isChecked

private fun parashaRow(heading: String): BySelector =
    By.res(ADAPTIVE_AUTOMATION_PACKAGE, "ParashaRow").hasDescendant(By.text(heading))

private fun automationResourceId(name: String): String = "$ADAPTIVE_AUTOMATION_PACKAGE:id/$name"
