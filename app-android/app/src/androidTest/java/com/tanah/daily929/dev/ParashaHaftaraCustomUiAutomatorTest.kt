package com.tanah.daily929.dev

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.StaleObjectException
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import androidx.test.uiautomator.waitForStableInActiveWindow
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.catalog.PerekCatalogLoader
import com.tanah.daily929.dev.content.AndroidContentDatabaseFactory
import com.tanah.daily929.dev.content.BundledContentDatabaseContracts
import com.tanah.daily929.dev.content.ContentDatabaseOpenResult
import com.tanah.daily929.dev.parasha.MinhagPreferences
import com.tanah.daily929.dev.parasha.ParashaCatalogLoader
import com.tanah.daily929.dev.parasha.ParashaCustomPreferences
import com.tanah.daily929.dev.parasha.ParashaDisplayBuilder
import com.tanah.daily929.dev.parasha.ParashaUnit
import com.tanah.daily929.dev.preferences.AndroidPreferenceKeyValueStore
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

private const val CUSTOM_BERESHIT_HEADING = "בראשית"
private const val CUSTOM_BERESHIT_UNIT_ID = 1
private const val HAFTARA_TITLE_PREFIX = "הפטרה - "
private const val HAFTARA_BUTTON_ID = "ParashaJumpHaftaraButton"
private const val HAFTARA_CUSTOM_ROW_ID = "ParashaHaftaraCustomRow"
private const val READER_ROWS_LIST_ID = "ParashaReaderRowsList"
private const val READER_ID = "ParashaReaderScreen"
private const val HOME_SCROLL_ID = "HomeScrollView"
private const val HOME_PARASHA_ID = "HomeParasha"
private const val PARASHA_LIST_ID = "ParashaListScreen"
private const val MAX_SECTION_SCROLLS = 60
private const val SECTION_SCROLL_PERCENT = 0.6f
private const val FINGERPRINT_ATTEMPTS = 3

/**
 * AC-1 device evidence: the Preferences Haftarah custom decides the reader's
 * default auxiliary reading, alternative customs stay selectable inside the
 * reader, and `כל המנהגים` renders every published variant as its own unmerged
 * section. Expectations are derived from the same bundled catalog the product
 * reads, so the assertions compare shell rendering against the data contract
 * rather than against hardcoded strings.
 */
@RunWith(AndroidJUnit4::class)
class ParashaHaftaraCustomUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val harness = AdaptiveDeviceHarness(instrumentation)
    private val device = harness.device
    private val homeRobot = HomeShellRobot(instrumentation)

    /** Opens the Parasha catalog through Home before each test. */
    @Before
    fun openParashaCatalog() {
        harness.assumeProductShellLane()
        harness.launchHome()
        resource(device, HOME_SCROLL_ID)
        checkNotNull(homeRobot.findByScrolling(HOME_PARASHA_ID)) { "HomeParasha missing on Home" }.click()
        resource(device, PARASHA_LIST_ID)
    }

    /** The custom switch changes the default reading; alternatives stay selectable and unmerged. */
    @Test
    fun haftaraCustomSelectionChangesDefaultAuxiliaryReading() {
        val customs = ParashaCustomPreferences(AndroidPreferenceKeyValueStore(harness.context))
        val original = customs.haftaraCustom
        try {
            val expectations = loadHaftaraCustomExpectations()
            selectAshkenaziInPreferences(device, homeRobot)
            val bereshitRow = By.res(ADAPTIVE_AUTOMATION_PACKAGE, "ParashaRow")
                .hasDescendant(By.text(CUSTOM_BERESHIT_HEADING))
            await(device, bereshitRow).click()
            await(device, By.res(ADAPTIVE_AUTOMATION_PACKAGE, READER_ID).desc("פרשת $CUSTOM_BERESHIT_HEADING"))
            resource(device, HAFTARA_BUTTON_ID)

            assertSingleVariantVisible(
                expectations.getValue(MinhagPreferences.HAFTARA_ASHKENAZI),
                expectations.getValue(MinhagPreferences.HAFTARA_SEFARADI),
            )
            selectReaderHaftaraChip("ספרדים")
            assertSingleVariantVisible(
                expectations.getValue(MinhagPreferences.HAFTARA_SEFARADI),
                expectations.getValue(MinhagPreferences.HAFTARA_ASHKENAZI),
            )
            assertUnmergedVariants(expectations)
        } finally {
            customs.haftaraCustom = original
        }
    }

    /** The `הפטרה` jump lands on the one visible variant, matching the catalog-derived custom range. */
    private fun assertSingleVariantVisible(expected: CustomExpectation, other: CustomExpectation) {
        assertTrue(
            "expected exactly one visible variant, got ${expected.titles}",
            expected.titles.size == 1,
        )
        resource(device, HAFTARA_BUTTON_ID).click()
        await(device, By.text(expected.titles.single()))
        await(device, By.text(expected.summaries.single()))
        assertFalse(
            "a different custom's section rendered: ${other.titles.single()}",
            device.hasObject(By.text(other.titles.single())),
        )
    }

    /** The in-reader selector offers every alternative custom; selecting one re-renders the reading. */
    private fun selectReaderHaftaraChip(label: String) {
        val row = resource(device, HAFTARA_CUSTOM_ROW_ID)
        for (option in MinhagPreferences.haftaraOptions) {
            checkNotNull(row.findObject(By.text(option.label))) {
                "alternative Haftarah custom ${option.label} is not selectable in the reader"
            }
        }
        checkNotNull(row.findObject(By.text(label))).click()
        device.awaitCustomSettledScreen()
    }

    /** `כל המנהגים` renders every published variant as its own titled section, never merged. */
    private fun assertUnmergedVariants(expectations: Map<String, CustomExpectation>) {
        selectReaderHaftaraChip("כל המנהגים")
        resource(device, HAFTARA_BUTTON_ID).click()
        val all = expectations.getValue(MinhagPreferences.ALL_CUSTOMS)
        assertTrue("test data precondition: בראשית publishes several variants", all.titles.size >= 2)
        val encountered = collectSectionTitlesToListEnd(device)
        for (title in all.titles) {
            assertTrue(
                "variant section $title missing; collected: $encountered",
                title in encountered,
            )
        }
    }

    /** Catalog-derived section titles and range summaries of בראשית per Haftarah custom. */
    private fun loadHaftaraCustomExpectations(): Map<String, CustomExpectation> {
        val sourceVersion = "${BuildConfig.VERSION_NAME}+${BuildConfig.VERSION_CODE}"
        val bundled = AndroidContentDatabaseFactory.create(
            harness.context,
            BundledContentDatabaseContracts.TANAH_VIEW,
            sourceVersion,
        )
        val opened = bundled.open()
        check(opened is ContentDatabaseOpenResult.Ready) { "packaged database unavailable" }
        return opened.database.use { database ->
            val catalog = ParashaCatalogLoader.load(database)
            val perekCatalog = PerekCatalogLoader.load(database)
            val unit = checkNotNull(catalog.getParasha(CUSTOM_BERESHIT_UNIT_ID)) { "בראשית missing" }
            buildCustomExpectations(unit, perekCatalog)
        }
    }
}

/** Scrolls forward from the first Haftara section, collecting every distinct section title. */
private fun collectSectionTitlesToListEnd(device: UiDevice): Set<String> {
    val titles = linkedSetOf<String>()
    var immobile = 0
    var guard = 0
    while (guard < MAX_SECTION_SCROLLS && immobile < 2) {
        guard++
        device.waitForIdle()
        device.findObjects(By.textStartsWith(HAFTARA_TITLE_PREFIX)).forEach { titles += it.text }
        val page = checkNotNull(device.findObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, READER_ROWS_LIST_ID)))
        val before = contentFingerprint(device)
        page.scroll(Direction.DOWN, SECTION_SCROLL_PERCENT)
        device.waitForIdle()
        immobile = if (contentFingerprint(device) == before) immobile + 1 else 0
    }
    device.findObjects(By.textStartsWith(HAFTARA_TITLE_PREFIX)).forEach { titles += it.text }
    return titles
}

/** Texts and positions of everything on screen, as the fingerprint of the scrolled position. */
private fun contentFingerprint(device: UiDevice): String {
    repeat(FINGERPRINT_ATTEMPTS) {
        val fingerprint = try {
            device.findObjects(By.enabled(true))
                .joinToString("|") { "${it.text}${it.visibleBounds.toShortString()}" }
        } catch (_: StaleObjectException) {
            null
        }
        if (fingerprint != null) return fingerprint
    }
    return "unstable-${System.nanoTime()}"
}

/** Selects אשכנזים through the product Preferences UI and returns to the Parasha catalog. */
private fun selectAshkenaziInPreferences(device: UiDevice, homeRobot: HomeShellRobot) {
    device.pressBack()
    resource(device, HOME_SCROLL_ID)
    checkNotNull(homeRobot.findByScrolling("HomePreferences")) { "HomePreferences missing on Home" }.click()
    resource(device, "SettingsPerekRow").click()
    resource(device, "HaftaraMinhagPicker").click()
    await(device, By.text("אשכנזים")).click()
    resource(device, "TopBarHomeButton").click()
    resource(device, HOME_SCROLL_ID)
    checkNotNull(homeRobot.findByScrolling(HOME_PARASHA_ID)) { "HomeParasha missing on Home" }.click()
    resource(device, PARASHA_LIST_ID)
}

/** The section titles and canonical range summaries the catalog predicts for one Haftarah custom. */
private class CustomExpectation(
    val titles: List<String>,
    val summaries: List<String>,
)

/** Derives the visible variant structure of one unit per custom exactly as the reader renders it. */
private fun buildCustomExpectations(unit: ParashaUnit, catalog: PerekCatalog?): Map<String, CustomExpectation> {
    val customs = listOf(
        MinhagPreferences.HAFTARA_ASHKENAZI,
        MinhagPreferences.HAFTARA_SEFARADI,
        MinhagPreferences.HAFTARA_TEMANI,
        MinhagPreferences.ALL_CUSTOMS,
    )
    val expectations = customs.associateWith { custom ->
        val variants = MinhagPreferences.visibleHaftarot(unit.haftarot, custom)
        CustomExpectation(
            titles = variants.map { "$HAFTARA_TITLE_PREFIX${it.label}" },
            summaries = variants.map { variant ->
                variant.ranges.joinToString(", ") { ParashaDisplayBuilder.rangeLabel(it, catalog) }
            },
        )
    }
    val singleSummaries = customs.take(3).map { expectations.getValue(it).summaries.single() }
    check(singleSummaries.distinct().size == singleSummaries.size) {
        "test data precondition: the unit's variant ranges must differ across customs"
    }
    return expectations
}

private fun resource(device: UiDevice, name: String): UiObject2 =
    await(device, By.res(ADAPTIVE_AUTOMATION_PACKAGE, name))

private fun await(device: UiDevice, selector: BySelector): UiObject2 =
    checkNotNull(device.wait(Until.findObject(selector), ADAPTIVE_CONTENT_TIMEOUT_MS)) { "Missing $selector" }

private fun UiDevice.awaitCustomSettledScreen() {
    val stable = waitForStableInActiveWindow(requireStableScreenshot = false)
    assertFalse("Parasha scroll did not settle", stable.isTimeout)
    waitForIdle()
}
