package com.tanah.daily929.dev

import android.app.Instrumentation
import android.graphics.Bitmap
import android.graphics.Color
import android.os.SystemClock
import android.view.accessibility.AccessibilityNodeInfo
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import com.tanah.daily929.dev.calendar.HebrewDateFormatting
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.shell.theme.BibleOnSiteTheme
import com.tanah.daily929.dev.tanahpedia.LocalPediaImageLoader
import com.tanah.daily929.dev.tanahpedia.PediaCategoryBrowsing
import com.tanah.daily929.dev.tanahpedia.PediaEntryActions
import com.tanah.daily929.dev.tanahpedia.PediaImageLoader
import com.tanah.daily929.dev.tanahpedia.PediaNavigationActions
import com.tanah.daily929.dev.tanahpedia.PediaOccurrenceTarget
import com.tanah.daily929.dev.tanahpedia.PediaSearchVisibility
import com.tanah.daily929.dev.tanahpedia.TanahpediaCategoryScreen
import com.tanah.daily929.dev.tanahpedia.TanahpediaEntryScreen
import com.tanah.daily929.dev.tanahpedia.TanahpediaLandingScreen
import com.tanah.daily929.dev.TanahpediaParityFixture.Companion.ALIAS_SLUG
import com.tanah.daily929.dev.TanahpediaParityFixture.Companion.BODY_MARKER
import com.tanah.daily929.dev.TanahpediaParityFixture.Companion.CANONICAL_SLUG
import com.tanah.daily929.dev.TanahpediaParityFixture.Companion.CANONICAL_TITLE
import com.tanah.daily929.dev.TanahpediaParityFixture.Companion.CATEGORY_ENTITY
import com.tanah.daily929.dev.TanahpediaParityFixture.Companion.ENTITY_ALT
import com.tanah.daily929.dev.TanahpediaParityFixture.Companion.ENTRY_ALT
import com.tanah.daily929.dev.TanahpediaParityFixture.Companion.LINKED_EVENT
import com.tanah.daily929.dev.TanahpediaParityFixture.Companion.LINKED_OBJECT
import com.tanah.daily929.dev.TanahpediaParityFixture.Companion.TODAY_ENTITY
import com.tanah.daily929.dev.TanahpediaParityFixture.Companion.TODAY_ENTRY
import com.tanah.daily929.dev.tanahpedia.pediaDate
import java.util.concurrent.atomic.AtomicReference
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Device coverage of Tanahpedia taxonomy, entry resolution/content, failure recovery, and date wiring. */
@RunWith(AndroidJUnit4::class)
class TanahpediaParityUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val harness = AdaptiveDeviceHarness(instrumentation)
    private val device = harness.device
    private val screen = TanahpediaParityHarness(instrumentation, harness)
    private val themeProbe = TanahpediaThemeProbe(instrumentation, device)

    /** The landing grid exposes the shared website hierarchy in order and today's Hebrew-date entities. */
    @Test
    fun landingShowsExactTaxonomyAndHebrewDateEntities() {
        val fixture = TanahpediaParityFixture()
        val dateBefore = pediaDate(System.currentTimeMillis())
        screen.showLanding(fixture)
        screen.awaitText(TODAY_ENTITY)
        val dateAfter = pediaDate(System.currentTimeMillis())

        val formattedDate = HebrewDateFormatting.formatDateNumber(dateAfter.toDateNumber())
        assertTrue(device.hasObject(By.text("היום בתנ\"ך - $formattedDate")))
        screen.awaitText(TODAY_ENTRY)
        val acceptedDates = setOf(dateBefore.month to dateBefore.day, dateAfter.month to dateAfter.day)
        val variables = fixture.operations(OPERATION_TODAY_ENTITIES).single().variables
        val requestedDate = variables.getValue("hebrewMonth").jsonPrimitive.int to
            variables.getValue("hebrewDay").jsonPrimitive.int
        assertTrue("today variables $requestedDate were not the launch Hebrew date $acceptedDates",
            requestedDate in acceptedDates)

        val taxonomyOrder = screen.labelsThroughFullScroll().filter { it in EXPECTED_TAXONOMY_LABELS }
        assertEquals(EXPECTED_TAXONOMY_LABELS, taxonomyOrder)
    }

    /** A synonym slug resolves inside the open entry page and lands on the canonical entry. */
    @Test
    fun synonymSlugResolvesToTheCanonicalEntryInPage() {
        val fixture = TanahpediaParityFixture()
        screen.showEntry(ALIAS_SLUG, fixture)
        screen.awaitText(CANONICAL_TITLE)

        val operations = fixture.requests.map { it.operation }
            .filter { it == OPERATION_ENTRY || it == OPERATION_SYNONYMS }
        assertEquals(
            listOf(OPERATION_ENTRY, OPERATION_SYNONYMS, OPERATION_ENTRY),
            operations,
        )
        val slugs = fixture.requests.filter {
            it.operation == OPERATION_ENTRY || it.operation == OPERATION_SYNONYMS
        }.map {
            (it.variables["uniqueName"] ?: it.variables.getValue("name")).jsonPrimitive.content
        }
        assertEquals(listOf(ALIAS_SLUG, ALIAS_SLUG, CANONICAL_SLUG), slugs)
    }

    /** One detail round trip publishes the badge, media, entities, occurrence, and live-scaled HTML. */
    @Test
    fun entryShowsSingleLoadSectionsImagesAndLiveArticleScale() {
        val fixture = TanahpediaParityFixture()
        val scale = mutableFloatStateOf(1f)
        val bitmap = Bitmap.createBitmap(32, 8, Bitmap.Config.ARGB_8888)
            .apply { eraseColor(Color.BLUE) }
            .asImageBitmap()
        val openedOccurrence = AtomicReference<PediaOccurrenceTarget>()
        screen.showEntry(
            CANONICAL_SLUG, fixture,
            scaleProvider = { scale.floatValue },
            imageLoader = { bitmap },
            openOccurrence = openedOccurrence::set,
        )

        screen.awaitText("זמן קריאה משוער: 2 דקות")
        screen.await(By.desc(ENTRY_ALT))
        screen.await(By.desc(ENTITY_ALT))
        screen.awaitText(LINKED_OBJECT)
        screen.awaitText(LINKED_EVENT)
        assertEquals(
            listOf(CANONICAL_SLUG),
            fixture.operations(OPERATION_ENTRY).map { it.variables.getValue("uniqueName").jsonPrimitive.content },
        )
        assertTrue(fixture.operations(OPERATION_SYNONYMS).isEmpty())

        val labels = screen.labelsInAccessibilityOrder()
        val entryImage = labels.indexOf(ENTRY_ALT)
        val entityImage = labels.indexOf(ENTITY_ALT)
        assertTrue("entry image label missing from $labels", entryImage >= 0)
        assertTrue("entity image label missing from $labels", entityImage >= 0)
        assertTrue("entry media did not precede entity media", entryImage < entityImage)
        assertEquals("shared media rendered more than once", 1, labels.count { it == ENTITY_ALT })

        screen.awaitText("פרטי ייחוס לתמונה").click()
        screen.awaitText("קרדיט בדיקה")
        screen.awaitText("מקור: מקור בדיקה")
        screen.awaitText("רישיון: נחלת הכלל")

        val body = By.textContains(BODY_MARKER)
        val initialHeight = screen.await(body).visibleBounds.height()
        assertTrue("entry body was not visible", initialHeight > 0)
        instrumentation.runOnMainSync { scale.floatValue = 1.5f }
        assertTrue(
            "open Tanahpedia HTML did not resize live",
            device.wait({
                (device.findObject(body)?.visibleBounds?.height() ?: 0) > initialHeight
            }, WAIT_MS) == true,
        )

        screen.clickTextAfterScrollingIntoView("בראשית יא ג")
        assertEquals(
            PediaOccurrenceTarget(
                ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.SEARCH, 11, 3),
                segmentStart = 1,
                segmentEnd = 2,
            ),
            openedOccurrence.get(),
        )
    }

    /** A system dark/light transition recolors the pure-Compose entry without recreating it. */
    @Test
    fun systemNightModeRepaintsOpenEntryWithoutRecreating() {
        val fixture = TanahpediaParityFixture()
        val bitmap = Bitmap.createBitmap(32, 8, Bitmap.Config.ARGB_8888)
            .apply { eraseColor(Color.BLUE) }
            .asImageBitmap()
        val initialMode = device.executeShellCommand("cmd uimode night").substringAfter(':').trim()
        try {
            themeProbe.setNightMode(dark = false)
            screen.showEntry(CANONICAL_SLUG, fixture, imageLoader = { bitmap })
            val activity = checkNotNull(instrumentation.resumedActivity())
            val body = By.textContains(BODY_MARKER)
            screen.await(body)
            themeProbe.awaitThemeInk(body, darkTheme = false)

            themeProbe.setNightMode(dark = true)
            themeProbe.awaitThemeInk(body, darkTheme = true)
            assertTrue("Tanahpedia activity was recreated entering night mode",
                instrumentation.resumedActivity() === activity)

            themeProbe.setNightMode(dark = false)
            themeProbe.awaitThemeInk(body, darkTheme = false)
            assertTrue("Tanahpedia activity was recreated leaving night mode",
                instrumentation.resumedActivity() === activity)
        } finally {
            device.executeShellCommand("cmd uimode night $initialMode")
        }
    }

    /** Offline landing and entry surfaces offer retry and recover without recreating the screen. */
    @Test
    fun offlineLandingAndEntryRetryRecoverContent() {
        val fixture = TanahpediaParityFixture()
        fixture.setOnline(false)
        screen.showLanding(fixture)
        screen.awaitText(OFFLINE_COPY)
        fixture.setOnline(true)
        screen.awaitText(RETRY).click()
        screen.awaitText(TODAY_ENTITY)
        assertTrue(fixture.operations(OPERATION_TODAY_ENTITIES).size >= 2)

        fixture.setOnline(false)
        screen.showEntry(CANONICAL_SLUG, fixture)
        screen.awaitText(OFFLINE_COPY)
        fixture.setOnline(true)
        screen.awaitText(RETRY).click()
        screen.awaitText(CANONICAL_TITLE)
        assertTrue(fixture.operations(OPERATION_ENTRY).size >= 2)
    }

    /** An initial category-list outage is retryable and the same listing recovers when connectivity returns. */
    @Test
    fun offlineCategoryRetriesAndRecoversRows() {
        val fixture = TanahpediaParityFixture()
        fixture.setOnline(false)
        screen.showCategory(fixture)
        screen.awaitText(OFFLINE_COPY)
        fixture.setOnline(true)
        screen.awaitText(RETRY).click()

        screen.awaitText(CATEGORY_ENTITY)
        assertTrue(fixture.operations(OPERATION_ENTITIES).size >= 2)
    }

}

/** Drives deterministic Tanahpedia screens inside the product shell activity. */
private class TanahpediaParityHarness(
    private val instrumentation: Instrumentation,
    private val harness: AdaptiveDeviceHarness,
) {
    private val device = harness.device

    fun showLanding(fixture: TanahpediaParityFixture) {
        harness.assumeProductShellLane()
        show {
            TanahpediaLandingScreen(
                repository = fixture.repository,
                back = {},
                openEntry = {},
                openCategory = {},
                modifier = Modifier.fillMaxSize(),
                searchOpen = false,
                showSearch = {},
            )
        }
    }

    fun showEntry(
        slug: String,
        fixture: TanahpediaParityFixture,
        scaleProvider: () -> Float = { 1f },
        imageLoader: PediaImageLoader? = null,
        openOccurrence: (PediaOccurrenceTarget) -> Unit = {},
    ) {
        harness.assumeProductShellLane()
        show {
            val actions = PediaEntryActions(
                {}, {}, {}, { perek -> "בראשית יא".takeIf { perek == 11 } }, openOccurrence,
            )
            val defaultImageLoader = LocalPediaImageLoader.current
            Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                CompositionLocalProvider(LocalPediaImageLoader provides (imageLoader ?: defaultImageLoader)) {
                    TanahpediaEntryScreen(slug, fixture.repository, actions, scaleProvider(), Modifier.fillMaxSize())
                }
            }
        }
    }

    fun showCategory(fixture: TanahpediaParityFixture) {
        harness.assumeProductShellLane()
        show {
            TanahpediaCategoryScreen(
                browsing = PediaCategoryBrowsing(ShellRoute.TanahpediaCategory("EVENT", null)),
                repository = fixture.repository,
                navigation = PediaNavigationActions({}, {}, {}),
                search = PediaSearchVisibility(false) {},
                modifier = Modifier.fillMaxSize(),
            )
        }
    }

    private fun show(content: @Composable () -> Unit): ComponentActivity {
        harness.launchHome()
        val activity = checkNotNull(instrumentation.resumedActivity()) as ComponentActivity
        instrumentation.runOnMainSync {
            activity.setContent {
                BibleOnSiteTheme {
                    Box(Modifier.fillMaxSize().safeDrawingPadding().semantics { testTagsAsResourceId = true }) {
                        content()
                    }
                }
            }
        }
        return activity
    }

    fun awaitText(text: String): UiObject2 = await(By.text(text))

    /** Accumulates accessibility labels at every scroll position without moving later rows before earlier ones. */
    fun labelsThroughFullScroll(): List<String> {
        val ordered = mutableListOf<String>()
        fun collect() {
            labelsInAccessibilityOrder().forEach { label ->
                if (label !in ordered) ordered += label
            }
        }
        collect()
        var settledSwipes = 0
        repeat(MAX_CONTENT_SCROLLS) {
            val before = ordered.toList()
            swipeContentUp()
            collect()
            settledSwipes = if (ordered == before) settledSwipes + 1 else 0
            if (settledSwipes == 2) return ordered
        }
        return ordered
    }

    private fun swipeContentUp() {
        val x = device.displayWidth / 2
        device.swipe(x, device.displayHeight * 4 / 5, x, device.displayHeight / 3, 18)
        device.waitForIdle()
    }

    /** Scrolls the single-column entry until [text] has a visible clickable center. */
    fun clickTextAfterScrollingIntoView(text: String) {
        var node = awaitText(text)
        repeat(6) {
            val bounds = node.visibleBounds
            val visibleCenter = bounds.centerX() in 0..device.displayWidth &&
                bounds.centerY() in 0..device.displayHeight
            if (visibleCenter && bounds.height() > 0) {
                node.click()
                return
            }
            val x = device.displayWidth / 2
            device.swipe(x, device.displayHeight * 4 / 5, x, device.displayHeight / 3, 18)
            device.waitForIdle()
            node = awaitText(text)
        }
        error("$text never gained a visible clickable center: ${node.visibleBounds}")
    }

    fun await(selector: BySelector): UiObject2 =
        checkNotNull(device.wait(Until.findObject(selector), WAIT_MS)) { "Missing UI node: $selector" }

    /** Accessibility-tree order, including image content descriptions, without merging duplicate siblings. */
    fun labelsInAccessibilityOrder(): List<String> {
        val root = instrumentation.uiAutomation.rootInActiveWindow ?: return emptyList()
        val labels = mutableListOf<String>()
        fun visit(node: AccessibilityNodeInfo) {
            node.text?.toString()?.takeIf(String::isNotBlank)?.let(labels::add)
            node.contentDescription?.toString()?.takeIf(String::isNotBlank)?.let(labels::add)
            for (index in 0 until node.childCount) {
                node.getChild(index)?.let(::visit)
            }
        }
        visit(root)
        return labels
    }
}

/** Measures actual entry-body glyph polarity across system theme changes. */
private class TanahpediaThemeProbe(
    private val instrumentation: Instrumentation,
    private val device: UiDevice,
) {
    /** Waits until glyph-core pixels are dark in a light theme or light in a dark theme. */
    fun awaitThemeInk(selector: BySelector, darkTheme: Boolean) {
        val deadline = SystemClock.uptimeMillis() + WAIT_MS
        var probe = measureThemeInk(selector)
        while (if (darkTheme) probe.inkLuminance <= DARK_INK_THRESHOLD else probe.inkLuminance >= LIGHT_INK_THRESHOLD) {
            check(SystemClock.uptimeMillis() < deadline) {
                "Timed out waiting for ${if (darkTheme) "dark" else "light"}-theme ink: $probe"
            }
            SystemClock.sleep(INK_POLL_MS)
            probe = measureThemeInk(selector)
        }
    }

    /** Estimates the ink polarity inside a text node from the pixels farthest from its dominant background. */
    private fun measureThemeInk(selector: BySelector): InkProbe {
        val bounds = checkNotNull(device.findObject(selector)) { "Missing measured UI node: $selector" }.visibleBounds
        val screenshot = checkNotNull(instrumentation.uiAutomation.takeScreenshot()) { "Screenshot unavailable" }
        try {
            val left = bounds.left.coerceAtLeast(0)
            val top = bounds.top.coerceAtLeast(0)
            val right = bounds.right.coerceAtMost(screenshot.width)
            val bottom = bounds.bottom.coerceAtMost(screenshot.height)
            check(right > left && bottom > top) { "Measured UI node is outside the screenshot: $bounds" }
            val width = right - left
            val height = bottom - top
            val pixels = IntArray(width * height)
            screenshot.getPixels(pixels, 0, width, left, top, width, height)
            val luminance = DoubleArray(pixels.size) { index ->
                val pixel = pixels[index]
                (Color.red(pixel) * 299 + Color.green(pixel) * 587 + Color.blue(pixel) * 114) / 255_000.0
            }
            val background = luminance.sorted()[luminance.size / 2]
            val sampleCount = (luminance.size / 100).coerceAtLeast(8)
            val ink = luminance
                .sortedByDescending { kotlin.math.abs(it - background) }
                .take(sampleCount)
                .average()
            return InkProbe(ink, background, sampleCount)
        } finally {
            screenshot.recycle()
        }
    }

    fun setNightMode(dark: Boolean) {
        device.executeShellCommand("cmd uimode night ${if (dark) "yes" else "no"}")
    }

    private data class InkProbe(val inkLuminance: Double, val backgroundLuminance: Double, val samples: Int)
}

private const val OPERATION_ENTRY = "TanahpediaEntry"
private const val OPERATION_SYNONYMS = "TanahpediaSynonymTargets"
private const val OPERATION_TODAY_ENTITIES = "TanahpediaTodayEntities"
private const val OPERATION_ENTITIES = "TanahpediaEntities"
private const val WAIT_MS = 10_000L
private const val INK_POLL_MS = 100L
private const val LIGHT_INK_THRESHOLD = 0.45
private const val DARK_INK_THRESHOLD = 0.55
private const val MAX_CONTENT_SCROLLS = 12
private const val RETRY = "נסו שוב"
private const val OFFLINE_COPY = "לא ניתן לטעון את התוכן. בדקו את החיבור לאינטרנט."
private val EXPECTED_TAXONOMY_LABELS = listOf(
    "אישים", "נביאים", "מלכים", "מפרשי התנ\"ך",
    "מקומות",
    "אירועים", "מלחמות",
    "אמרות", "נבואות",
    "חפצים", "כלי מקדש", "גרמי שמיים",
    "בעלי חיים", "בהמות", "חיות", "עופות", "שרצים", "טהורים", "טמאים",
    "צמחים",
    "ספרים", "ספרי תנ\"ך",
    "עמים",
)
