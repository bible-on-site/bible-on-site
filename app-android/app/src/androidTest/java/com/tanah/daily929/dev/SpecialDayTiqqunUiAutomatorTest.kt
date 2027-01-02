package com.tanah.daily929.dev

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.StaleObjectException
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.UiScrollable
import androidx.test.uiautomator.UiSelector
import androidx.test.uiautomator.Until
import kotlin.math.abs
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

private const val PARASHA_LIST_ID = "ParashaListScreen"
private const val PARASHA_LIST_SCROLL_ID = "ParashaList"
private const val SPECIAL_READER_ID = "SpecialDayReaderScreen"
private const val TIQQUN_TOOLBAR_ID = "TiqqunToolbar"
private const val TIQQUN_DIVISION_SECTION_ID = "TiqqunDivisionSection"
private const val TIQQUN_HAFTARAH_VARIANTS_ID = "TiqqunHaftarahVariants"
private const val TIQQUN_HAFTARAH_PARCHMENT_ID = "TiqqunHaftarahParchment"
private const val TIQQUN_SCROLLS_ID = "TiqqunScrolls"
private const val SHEKALIM_NAME = "שבת שקלים"
private const val SHEKALIM_ROW_ID = "SpecialDayRow-שבת-שקלים"
private const val SHEKALIM_OPENING_ROW = "וידבר ה' אל משה לאמר כי תשא"
private const val SIMCHAT_TORAH_NAME = "שמחת תורה"
private const val SIMCHAT_TORAH_ROW_ID = "SpecialDayRow-שמחת-תורה"
private const val SHABBAT_HAGADOL_NAME = "שבת הגדול"
private const val SHABBAT_HAGADOL_ROW_ID = "SpecialDayRow-שבת-הגדול"
private const val FIRST_SCROLL_TITLE = "ספר ראשון"
private const val SECOND_SCROLL_TITLE = "ספר שני"
private const val THIRD_SCROLL_TITLE = "ספר שלישי"

/** Opens representative special-day tiqqun readings from the shared catalog. */
@RunWith(AndroidJUnit4::class)
class SpecialDayTiqqunUiAutomatorTest {
    private val harness = AdaptiveDeviceHarness(InstrumentationRegistry.getInstrumentation())
    private val device = harness.device
    private val probe = SpecialDayTiqqunProbe(device)

    /** Opens the Parasha catalog through Home before each test. */
    @Before
    fun openParashaCatalog() {
        harness.assumeProductShellLane()
        harness.launchHome()
        val home = UiScrollable(UiSelector().resourceId(automationResourceId("HomeScrollView")))
        assertTrue(home.scrollIntoView(UiSelector().resourceId(automationResourceId("HomeParasha"))))
        probe.resource("HomeParasha").click()
        probe.resource(PARASHA_LIST_ID)
    }

    /** שבת שקלים starts with one addition scroll and exposes both ordinary and Rosh-Chodesh divisions. */
    @Test
    fun shekalimSwitchesBetweenShabbatAndRoshChodeshScrollUse() {
        probe.openSpecial(SHEKALIM_ROW_ID, SHEKALIM_NAME)
        probe.assertOpeningRowNearViewportTop()
        probe.showReadingTop()
        probe.resource(TIQQUN_DIVISION_SECTION_ID)

        probe.assertTorahTitle(1, SECOND_SCROLL_TITLE)
        assertNull(device.findObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, torahTitleId(0))))

        probe.clickDivision("rosh-chodesh")
        // Switching divisions preserves the reading row, intentionally scrolling the
        // division header away; return to the top before comparing scroll titles.
        probe.showReadingTop()
        probe.assertTorahTitle(0, SECOND_SCROLL_TITLE)
        probe.assertTorahTitle(1, THIRD_SCROLL_TITLE)
    }

    /** שמחת תורה lays out its three Torah scrolls and both documented divisions. */
    @Test
    fun simchatTorahShowsThreeScrollsAndDivisionChoices() {
        probe.openSpecial(SIMCHAT_TORAH_ROW_ID, SIMCHAT_TORAH_NAME)
        probe.showReadingTop()
        probe.resource(TIQQUN_DIVISION_SECTION_ID)

        probe.assertTorahTitle(0, FIRST_SCROLL_TITLE)
        probe.assertTorahTitle(1, SECOND_SCROLL_TITLE)
        probe.assertTorahTitle(2, THIRD_SCROLL_TITLE)
        probe.showReadingTop()
        probe.resource("TiqqunDivision-weekday")
        probe.assertAliyahVisible("8")
        probe.clickDivision("shabbat")
        probe.showReadingTop()
        probe.assertAliyahVisible("9")
    }

    /** שבת הגדול has no Torah division and still opens directly on its Haftarah scroll. */
    @Test
    fun shabbatHagadolOpensHaftarahWithoutTorahScrolls() {
        probe.openSpecial(SHABBAT_HAGADOL_ROW_ID, SHABBAT_HAGADOL_NAME)

        assertNull(device.findObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, TIQQUN_DIVISION_SECTION_ID)))
        assertNull(device.findObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, torahTitleId(0))))
        probe.resource(TIQQUN_HAFTARAH_VARIANTS_ID)
        assertTrue(probe.resource(TIQQUN_HAFTARAH_PARCHMENT_ID).visibleBounds.height() > 0)
    }
}

/** Device interactions and assertions shared by the special-day reader tests. */
private class SpecialDayTiqqunProbe(private val device: androidx.test.uiautomator.UiDevice) {
    fun openSpecial(rowId: String, name: String) {
        val list = UiScrollable(UiSelector().resourceId(automationResourceId(PARASHA_LIST_SCROLL_ID)))
        val row = device.findObject(UiSelector().resourceId(automationResourceId(rowId)))
        // Compose can report a still-scrollable LazyColumn as motionless for one swipe;
        // keep paging through the finite catalog instead of trusting scrollIntoView once.
        var swipes = 0
        while (!row.exists() && swipes++ < MAX_LIST_SWIPES) list.scrollForward()
        assertTrue("$rowId did not scroll into view", row.exists())
        row.click()
        checkNotNull(
            device.wait(
                Until.findObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, SPECIAL_READER_ID).desc(name)),
                ADAPTIVE_CONTENT_TIMEOUT_MS,
            ),
        ) { "Missing special reader $name" }
        resource(TIQQUN_TOOLBAR_ID)
    }

    fun assertOpeningRowNearViewportTop() {
        assertTrue(
            "the opening pasuk did not stay aligned to the reading viewport",
            device.wait({
                try {
                    val scrolls = device.findObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, TIQQUN_SCROLLS_ID))
                    val opening = device.findObject(By.descContains(SHEKALIM_OPENING_ROW))
                    scrolls != null && opening != null &&
                        abs(opening.visibleBounds.top - scrolls.visibleBounds.top) <= ROW_ALIGNMENT_TOLERANCE_PX
                } catch (_: StaleObjectException) {
                    false
                }
            }, ADAPTIVE_CONTENT_TIMEOUT_MS),
        )
    }

    fun showReadingTop() {
        val scrolls = UiScrollable(UiSelector().resourceId(automationResourceId(TIQQUN_SCROLLS_ID)))
        repeat(MAX_READING_TOP_SWIPES) { scrolls.scrollBackward() }
    }

    fun assertTorahTitle(index: Int, expected: String) {
        val titleId = torahTitleId(index)
        val scrolls = UiScrollable(UiSelector().resourceId(automationResourceId(TIQQUN_SCROLLS_ID)))
        var swipes = 0
        while (
            device.findObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, titleId)) == null &&
            swipes++ < MAX_SURFACE_SWIPES
        ) {
            scrolls.scrollForward()
        }
        val actual = device.wait({
            try {
                device.findObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, titleId))?.text
            } catch (_: StaleObjectException) {
                null
            }
        }, ADAPTIVE_CONTENT_TIMEOUT_MS)
        assertEquals(expected, actual)
    }

    fun assertAliyahVisible(ordinal: String) {
        val aliyahId = "TiqqunAliyah-$ordinal"
        val links = resource("TiqqunAliyahLinks")
        val y = links.visibleBounds.centerY()
        var swipes = 0
        // The RTL row extends toward the left, so reveal later aliyot by dragging right.
        while (
            device.findObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, aliyahId)) == null &&
            swipes++ < MAX_HORIZONTAL_SWIPES
        ) {
            assertTrue(
                "TiqqunAliyahLinks did not accept a horizontal drag",
                device.swipe(device.displayWidth / 4, y, device.displayWidth * 3 / 4, y, HORIZONTAL_DRAG_STEPS),
            )
            device.waitForIdle()
        }
        assertTrue(
            "$aliyahId did not scroll into view",
            device.findObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, aliyahId)) != null,
        )
    }

    fun clickDivision(id: String) {
        val chipId = "TiqqunDivision-$id"
        val selector = UiScrollable(UiSelector().resourceId(automationResourceId("TiqqunDivisionSelector")))
        selector.setAsHorizontalList()
        assertTrue(
            "$chipId did not scroll into view",
            selector.scrollIntoView(UiSelector().resourceId(automationResourceId(chipId))),
        )
        resource(chipId).click()
    }

    fun resource(name: String): UiObject2 =
        checkNotNull(
            device.wait(Until.findObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, name)), ADAPTIVE_CONTENT_TIMEOUT_MS),
        ) { "Missing $name" }
}

private fun torahTitleId(index: Int): String = "TiqqunScrollTitle-torah-$index"

private fun automationResourceId(name: String): String = "$ADAPTIVE_AUTOMATION_PACKAGE:id/$name"

private const val MAX_LIST_SWIPES = 14
private const val MAX_READING_TOP_SWIPES = 4
private const val MAX_SURFACE_SWIPES = 8
private const val MAX_HORIZONTAL_SWIPES = 6
private const val HORIZONTAL_DRAG_STEPS = 24
private const val ROW_ALIGNMENT_TOLERANCE_PX = 40
