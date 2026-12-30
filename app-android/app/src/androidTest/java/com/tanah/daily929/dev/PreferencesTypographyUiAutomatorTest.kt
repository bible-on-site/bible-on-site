package com.tanah.daily929.dev

import android.app.Instrumentation
import android.os.SystemClock
import android.util.TypedValue
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.UiScrollable
import androidx.test.uiautomator.UiSelector
import androidx.test.uiautomator.Until
import com.tanah.daily929.dev.content.AndroidAtomicFileRename
import com.tanah.daily929.dev.moadim.MoadimCache
import com.tanah.daily929.dev.moadim.MoadimCatalogue
import com.tanah.daily929.dev.moadim.MoadimRepository
import com.tanah.daily929.dev.moadim.Moed
import com.tanah.daily929.dev.moadim.MoedRange
import com.tanah.daily929.dev.moadim.MoedSection
import com.tanah.daily929.dev.network.ApiHttpResponse
import com.tanah.daily929.dev.network.GraphQLOperationClient
import com.tanah.daily929.dev.network.ReaderGraphQLService
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.reader.model.PasukDisplayItems
import java.io.Closeable
import java.io.File
import java.net.URI
import kotlin.math.abs
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Verifies live typography updates and durable font preferences in the product shell. */
@RunWith(AndroidJUnit4::class)
class PreferencesTypographyUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val harness = AdaptiveDeviceHarness(instrumentation)
    private val robot = TypographyUiRobot(instrumentation, harness)
    private val device = harness.device

    /** Open Parasha, Masora and Moed readers repaint immediately when the pasuk font preference changes. */
    @Test
    fun pasukFontSizeChangeRepaintsOpenDivisionReadersLive() {
        harness.assumeProductShellLane()
        MoadimTypographyFixture(harness.context.filesDir).use {
            harness.launchReader()
            val surface = checkNotNull(instrumentation.awaitReaderSurface(ADAPTIVE_CONTENT_TIMEOUT_MS))
            val preferences = surface.preferences
            val original = TypographyPreferenceSnapshot.capture(preferences)
            try {
                instrumentation.runOnMainSync {
                    preferences.fontFactor = 1.0
                    preferences.pasukFontPercent = 100.0
                    preferences.articleFontPercent = 100.0
                    preferences.lastLearntPerek = null
                    preferences.masoraMenuEnabled = true
                }
                device.pressBack()
                assertTrue("reader Back did not return Home", harness.waitForResource(ID_HOME_SCROLL))

                robot.openParashaReader()
                robot.assertLivePasukScale(
                    preferences,
                    By.res(ADAPTIVE_AUTOMATION_PACKAGE, PARASHA_PASUK_ROW),
                    "Parasha",
                )
                robot.returnHome()

                robot.openMasoraReader()
                robot.assertLivePasukScale(preferences, By.textContains(MASORA_FIRST_PASUK), "Masora")
                robot.returnHome()

                robot.openMoedReader()
                robot.assertLivePasukScale(preferences, By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_PASUK_TEXT), "Moed")
            } finally {
                instrumentation.runOnMainSync { original.restore(preferences) }
            }
        }
    }

    /** Font preference writes reach the durable MAUI-compatible file and drive the reader after recreation. */
    @Test
    fun fontSizePreferencesPersistAcrossActivityRecreation() {
        harness.assumeProductShellLane()
        harness.launchReader()
        val surface = checkNotNull(instrumentation.awaitReaderSurface(ADAPTIVE_CONTENT_TIMEOUT_MS))
        val preferences = surface.preferences
        val original = TypographyPreferenceSnapshot.capture(preferences)
        try {
            instrumentation.runOnMainSync {
                preferences.fontFactor = PERSISTED_FONT_FACTOR
                preferences.pasukFontPercent = PERSISTED_PASUK_PERCENT
                preferences.articleFontPercent = PERSISTED_ARTICLE_PERCENT
            }
            awaitTypographyDiskWrite()

            val originalActivity = checkNotNull(instrumentation.resumedActivity())
            checkNotNull(instrumentation.recreateAndAwaitResumed(originalActivity, ADAPTIVE_CONTENT_TIMEOUT_MS)) {
                "reader activity did not recreate"
            }
            val recreatedSurface = checkNotNull(instrumentation.awaitReaderSurface(ADAPTIVE_CONTENT_TIMEOUT_MS))
            val recreatedPreferences = recreatedSurface.preferences
            assertTrue(
                "activity recreation reused the in-memory preference object",
                recreatedPreferences !== preferences,
            )
            instrumentation.runOnMainSync {
                assertEquals(PERSISTED_FONT_FACTOR, recreatedPreferences.fontFactor, FLOAT_TOLERANCE)
                assertEquals(PERSISTED_PASUK_PERCENT, recreatedPreferences.pasukFontPercent, FLOAT_TOLERANCE)
                assertEquals(PERSISTED_ARTICLE_PERCENT, recreatedPreferences.articleFontPercent, FLOAT_TOLERANCE)
            }
            assertTrue(
                "recreated scripture did not load",
                harness.waitForResource(ID_PASUK_TEXT, ADAPTIVE_CONTENT_TIMEOUT_MS),
            )

            val factor = (PERSISTED_FONT_FACTOR * PERSISTED_PASUK_PERCENT / 100.0).toFloat()
            val fontSp = PasukDisplayItems.PASUK_FONT_SIZE_BASE * factor
            val expectedPx = TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_SP,
                fontSp,
                recreatedSurface.resources.displayMetrics,
            )
            instrumentation.await("the persisted scaled scripture") {
                val row = recreatedSurface.carousel.currentPage()?.findViewById<TextView>(R.id.PasukText)
                row != null && abs(row.textSize - expectedPx) <= TEXT_SIZE_TOLERANCE_PX
            }
        } finally {
            instrumentation.runOnMainSync { original.restore(preferences) }
        }
    }

    /** An article open in the product shell repaints when the article font preference changes. */
    @Test
    fun articleFontSizeChangeRepaintsOpenProductShellArticleLive() {
        harness.assumeProductShellLane()
        device.withoutStarterRefresh {
            harness.context.withSeededStarterArticles(withDetail = true) { firstTitle, _ ->
                harness.launchReader()
                val surface = checkNotNull(instrumentation.awaitReaderSurface(ADAPTIVE_CONTENT_TIMEOUT_MS))
                val preferences = surface.preferences
                val original = TypographyPreferenceSnapshot.capture(preferences)
                try {
                    instrumentation.runOnMainSync {
                        preferences.fontFactor = 1.0
                        preferences.articleFontPercent = 100.0
                    }
                    harness.clickResource(ID_ARTICLES_BUTTON)
                    robot.awaitObject(By.text(firstTitle)).click()
                    robot.awaitObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_ARTICLE_DETAIL))
                    instrumentation.await("the cached product-shell article body") {
                        robot.articleBody()?.text?.contains("גוף מאמר הבדיקה") == true
                    }
                    val before = instrumentation.onMain { checkNotNull(robot.articleBody()).textSize }

                    instrumentation.runOnMainSync { preferences.articleFontPercent = ENLARGED_FONT_PERCENT }
                    instrumentation.await("live product-shell article font repaint") {
                        val size = robot.articleBody()?.textSize
                        size != null && size > before
                    }
                    instrumentation.runOnMainSync {
                        assertEquals(
                            before * LIVE_SCALE_FACTOR,
                            checkNotNull(robot.articleBody()).textSize,
                            TEXT_SIZE_TOLERANCE_PX,
                        )
                    }
                } finally {
                    instrumentation.runOnMainSync { original.restore(preferences) }
                }
            }
        }
    }

    private fun awaitTypographyDiskWrite() {
        val dataDir = checkNotNull(harness.context.filesDir.parentFile)
        val file = File(dataDir, "shared_prefs/${harness.context.packageName}_preferences.xml")
        val deadline = SystemClock.uptimeMillis() + ADAPTIVE_INTERACTION_TIMEOUT_MS
        while (SystemClock.uptimeMillis() < deadline) {
            val xml = runCatching { file.readText() }.getOrNull().orEmpty()
            val persisted = xml.contains("\"${AppPreferences.KEY_FONT_FACTOR}\">$PERSISTED_FONT_FACTOR<") &&
                xml.contains("\"${AppPreferences.KEY_PASUK_FONT_PERCENT}\">$PERSISTED_PASUK_PERCENT<") &&
                xml.contains("\"${AppPreferences.KEY_ARTICLE_FONT_PERCENT}\">$PERSISTED_ARTICLE_PERCENT<")
            if (persisted) return
            SystemClock.sleep(POLL_MS)
        }
        error("font preferences did not reach the durable preferences file")
    }
}

private class TypographyUiRobot(
    private val instrumentation: Instrumentation,
    private val harness: AdaptiveDeviceHarness,
) {
    private val device = harness.device

    fun openParashaReader() {
        openHomeTile("HomeParasha")
        awaitObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, "ParashaListScreen"))
        awaitObject(
            By.res(ADAPTIVE_AUTOMATION_PACKAGE, "ParashaListItem").hasDescendant(By.text("בראשית")),
        ).click()
        awaitObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, "ParashaReaderScreen"))
        awaitObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, PARASHA_PASUK_ROW))
    }

    fun openMasoraReader() {
        openHomeTile("HomeMasora")
        awaitObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, "MasoraReaderSurface"))
        awaitObject(By.textContains(MASORA_FIRST_PASUK))
    }

    fun openMoedReader() {
        openHomeTile("HomeMoadim")
        awaitObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, "MoedName")).click()
        awaitObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, "MoedRowsCollection"))
        awaitObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_PASUK_TEXT))
    }

    private fun openHomeTile(id: String) {
        val scroll = UiScrollable(UiSelector().resourceId("$ADAPTIVE_AUTOMATION_PACKAGE:id/$ID_HOME_SCROLL"))
        val tile = UiSelector().resourceId("$ADAPTIVE_AUTOMATION_PACKAGE:id/$id")
        assertTrue("$id was not present in Home", scroll.scrollIntoView(tile))
        awaitObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, id)).click()
    }

    fun returnHome() {
        repeat(MAX_HOME_BACK_PRESSES) {
            val homeVisible = device.wait(
                Until.hasObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_HOME_SCROLL)),
                HOME_CHECK_MS,
            )
            if (homeVisible == true) {
                return
            }
            device.pressBack()
            device.waitForIdle()
        }
        assertTrue("did not return Home", harness.waitForResource(ID_HOME_SCROLL, ADAPTIVE_CONTENT_TIMEOUT_MS))
    }

    fun assertLivePasukScale(preferences: AppPreferences, selector: BySelector, surface: String) {
        val before = checkNotNull(currentHeight(selector)) { "$surface scripture row missing" }
        instrumentation.runOnMainSync { preferences.pasukFontPercent = ENLARGED_FONT_PERCENT }
        assertTrue(
            "$surface did not repaint larger after the pasuk font preference changed",
            device.wait({ currentHeight(selector)?.let { it > before } == true }, ADAPTIVE_INTERACTION_TIMEOUT_MS),
        )
        val enlarged = checkNotNull(currentHeight(selector)) { "$surface scripture row missing" }
        assertTrue("$surface height did not grow: before=$before after=$enlarged", enlarged > before)

        instrumentation.runOnMainSync { preferences.pasukFontPercent = 100.0 }
        assertTrue(
            "$surface did not repaint smaller after the pasuk font preference reset",
            device.wait({ currentHeight(selector)?.let { it < enlarged } == true }, ADAPTIVE_INTERACTION_TIMEOUT_MS),
        )
    }

    private fun currentHeight(selector: BySelector): Int? = device.findObject(selector)?.visibleBounds?.height()

    fun awaitObject(selector: BySelector): UiObject2 {
        assertNotNull("Missing $selector", device.wait(Until.findObject(selector), ADAPTIVE_CONTENT_TIMEOUT_MS))
        return checkNotNull(device.findObject(selector)) { "$selector disappeared after appearing" }
    }

    fun articleBody(): TextView? {
        val root = instrumentation.resumedActivity()?.window?.decorView?.rootView
        val scroll = root?.findViewById<ScrollView>(R.id.ArticleDetailContent)
        val column = scroll?.getChildAt(0) as? LinearLayout
        return column?.getChildAt(1) as? TextView
    }
}

private class MoadimTypographyFixture(private val filesDir: File) : Closeable {
    private val cacheFile = File(filesDir, "moadim_cache.json")
    private val previousCache = cacheFile.takeIf(File::isFile)?.readBytes()
    private val previousService = MoadimRepository.serviceOverride

    init {
        val moed = Moed(
            id = 9_601,
            slug = "typography-fixture",
            name = "מועד בדיקה",
            summary = "מועד לבדיקת גודל גופן",
            hebrewMonth = "ניסן",
            dateLabel = "טו בניסן",
            annualOrder = 1,
            published = true,
            sections = listOf(
                MoedSection(
                    id = 9_602,
                    label = "קריאה",
                    position = 1,
                    ranges = listOf(MoedRange(9_603, 1, 1, 1, 1, 2)),
                ),
            ),
        )
        val catalogue = MoadimCatalogue(listOf(moed))
        MoadimCache(filesDir, AndroidAtomicFileRename).write(catalogue)
        val catalogueJson = Json.encodeToString(MoadimCatalogue.serializer(), catalogue)
        val moedJson = Json.encodeToString(Moed.serializer(), moed)
        val client = GraphQLOperationClient(
            endpoint = URI("https://fixture.invalid/graphql"),
            transport = { request ->
                val operation = request.body.toString(Charsets.UTF_8)
                val data = if (operation.contains("GetMoed")) {
                    """{"data":{"moed":$moedJson}}"""
                } else {
                    """{"data":$catalogueJson}"""
                }
                ApiHttpResponse(HTTP_OK, data.toByteArray(Charsets.UTF_8))
            },
        )
        MoadimRepository.serviceOverride = ReaderGraphQLService(client)
    }

    override fun close() {
        MoadimRepository.serviceOverride = previousService
        if (previousCache == null) cacheFile.delete() else cacheFile.writeBytes(previousCache)
    }
}

private data class TypographyPreferenceSnapshot(
    val fontFactor: Double,
    val pasukFontPercent: Double,
    val articleFontPercent: Double,
    val lastLearntPerek: Int?,
    val masoraMenuEnabled: Boolean,
) {
    fun restore(preferences: AppPreferences) {
        preferences.fontFactor = fontFactor
        preferences.pasukFontPercent = pasukFontPercent
        preferences.articleFontPercent = articleFontPercent
        preferences.lastLearntPerek = lastLearntPerek
        preferences.masoraMenuEnabled = masoraMenuEnabled
    }

    companion object {
        fun capture(preferences: AppPreferences) = TypographyPreferenceSnapshot(
            fontFactor = preferences.fontFactor,
            pasukFontPercent = preferences.pasukFontPercent,
            articleFontPercent = preferences.articleFontPercent,
            lastLearntPerek = preferences.lastLearntPerek,
            masoraMenuEnabled = preferences.masoraMenuEnabled,
        )
    }
}

private const val ENLARGED_FONT_PERCENT = 150.0
private const val FLOAT_TOLERANCE = 0.0001
private const val HOME_CHECK_MS = 500L
private const val HTTP_OK = 200
private const val LIVE_SCALE_FACTOR = 1.5f
private const val MASORA_FIRST_PASUK = "בְּרֵאשִׁ֖ית"
private const val MAX_HOME_BACK_PRESSES = 4
private const val PARASHA_PASUK_ROW = "ParashaPasukRow"
private const val PERSISTED_ARTICLE_PERCENT = 110.0
private const val PERSISTED_FONT_FACTOR = 1.25
private const val PERSISTED_PASUK_PERCENT = 120.0
private const val POLL_MS = 50L
private const val TEXT_SIZE_TOLERANCE_PX = 0.5f
