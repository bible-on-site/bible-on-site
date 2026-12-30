package com.tanah.daily929.dev

import android.app.Instrumentation
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import com.tanah.daily929.dev.articles.ArticleContentCache
import com.tanah.daily929.dev.articles.ArticleRepository
import com.tanah.daily929.dev.articles.SqliteArticleContentStore
import com.tanah.daily929.dev.articles.ui.ArticleDetailActions
import com.tanah.daily929.dev.articles.ui.ArticleDetailData
import com.tanah.daily929.dev.articles.ui.ArticleDetailScreen
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.network.GetStarterOperation
import com.tanah.daily929.dev.network.ReaderAuthor
import com.tanah.daily929.dev.preferences.AndroidPreferenceKeyValueStore
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.shell.theme.BibleOnSiteTheme
import java.io.IOException
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference
import kotlin.io.path.createTempDirectory
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/** Captures what scripture and article sharing hand to Android while the device is in airplane mode. */
@RunWith(AndroidJUnit4::class)
class SharingUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext
    private val device = UiDevice.getInstance(instrumentation)
    private val preferences = AppPreferences(AndroidPreferenceKeyValueStore(context))
    private val shares = ShareSheetRecorder()
    private var maskingWasEnabled = true

    /** Goes offline and intercepts the share sheet before the app can open it. */
    @Before
    fun goOffline() {
        maskingWasEnabled = preferences.divineNameMaskingEnabled
        preferences.divineNameMaskingEnabled = true
        device.setAirplaneMode(true)
        assertEquals(1, Settings.Global.getInt(context.contentResolver, Settings.Global.AIRPLANE_MODE_ON))
        instrumentation.addMonitor(shares)
    }

    /** Restores connectivity and the masking preference. */
    @After
    fun goOnline() {
        instrumentation.removeMonitor(shares)
        device.setAirplaneMode(false)
        preferences.divineNameMaskingEnabled = maskingWasEnabled
    }

    /** The reader menu shares the whole perek with its unanchored canonical URL. */
    @Test
    fun wholePerekShareCarriesNoAnchor() {
        launchPerek(1)
        device.resource("ReaderMenuButton").click()
        device.label("שיתוף הפרק").click()

        val lines = shares.sharedText().lines()
        assertEquals("בראשית א", lines.first())
        assertEquals("https://תנך.co.il/929/1", lines.last())
        assertEquals(1, lines.count { it.startsWith("https://") })
    }

    /** Pesukim 2-4 copy exactly as displayed, masking included, and share anchored at pasuk 2. */
    @Test
    fun selectionCopiesDisplayedTextAndAnchorsAtItsFirstPasuk() {
        launchPerek(1)
        val displayed = selectPesukim("ב", "ג", "ד")
        assertTrue("divine name is not masked on screen", displayed.all { "א-להים" in it })

        device.resource("SelectionShareButton").click()
        val expected = listOf("בראשית א", "") + displayed
        assertEquals(expected + "https://תנך.co.il/929/1#pasuk-2", shares.sharedText().lines())

        device.resource("SelectionCopyButton").click()
        assertTrue(device.wait(Until.gone(By.res(AUTOMATION_PACKAGE, "SelectionBar")), TIMEOUT_MS) == true)
        val copied = instrumentation.clipboardText()
        assertEquals(expected, copied.lines())
    }

    /** Selection entry vibrates once; long-pressing more pesukim inside the active mode does not re-vibrate. */
    @Test
    fun enteringSelectionTriggersOneHapticOnly() {
        launchPerek(1)
        val surface = checkNotNull(instrumentation.awaitReaderSurface(STARTUP_TIMEOUT_MS))
        val vibrations = AtomicInteger()
        var restoreHaptics: (() -> Unit)? = null
        instrumentation.runOnMainSync {
            val productionHaptics = surface.triggerSelectionHaptics
            surface.triggerSelectionHaptics = { vibrations.incrementAndGet() }
            restoreHaptics = { surface.triggerSelectionHaptics = productionHaptics }
        }
        try {
            device.pasuk("ב").longClick()
            assertTrue(
                device.wait(
                    Until.hasObject(
                        By.res(AUTOMATION_PACKAGE, ID_SELECTION_COUNT_LABEL).text(ADAPTIVE_SELECTION_ONE_PASUK),
                    ),
                    TIMEOUT_MS,
                ),
            )
            assertEquals(1, vibrations.get())

            device.pasuk("ג").longClick()
            assertTrue(
                device.wait(
                    Until.hasObject(By.res(AUTOMATION_PACKAGE, ID_SELECTION_COUNT_LABEL).text("2 פסוקים נבחרו")),
                    TIMEOUT_MS,
                ) == true,
            )
            assertEquals(1, vibrations.get())

            device.resource("SelectionBackButton").click()
            assertTrue(device.wait(Until.gone(By.res(AUTOMATION_PACKAGE, "SelectionBar")), TIMEOUT_MS) == true)
            device.pasuk("ד").longClick()
            assertTrue(
                device.wait(
                    Until.hasObject(
                        By.res(AUTOMATION_PACKAGE, ID_SELECTION_COUNT_LABEL).text(ADAPTIVE_SELECTION_ONE_PASUK),
                    ),
                    TIMEOUT_MS,
                ),
            )
            assertEquals(2, vibrations.get())
        } finally {
            instrumentation.runOnMainSync {
                restoreHaptics?.invoke()
                surface.controller.clearSelection()
            }
        }
    }

    /** Selecting every pasuk of a perek is the whole-perek share. */
    @Test
    fun selectingEveryPasukDropsTheAnchor() {
        launchPerek(TWO_PASUK_PEREK_ID)
        selectPesukim("א", "ב")

        device.resource("SelectionShareButton").click()

        assertEquals("https://תנך.co.il/929/$TWO_PASUK_PEREK_ID", shares.sharedText().lines().last())
    }

    /** An article shares its name, author and canonical article URL without its body being reachable. */
    @Test
    fun articleShareCarriesNameAuthorAndCanonicalLink() {
        val directory = createTempDirectory(context.cacheDir.toPath(), "sharing").toFile()
        try {
            showOfflineArticle(ArticleContentCache(SqliteArticleContentStore(directory)))
            device.label("שתף").click()

            assertEquals(
                "מאמר לשיתוף - הרב המשתף\nhttps://תנך.co.il/929/11/91002",
                shares.sharedText(),
            )
            assertEquals("שתף מאמר", shares.title())
        } finally {
            directory.deleteRecursively()
        }
    }

    private fun launchPerek(perekId: Int) {
        context.startActivity(
            Intent(Intent.ACTION_VIEW, Uri.parse("https://xn--febl3a.co.il/929/$perekId"))
                .setPackage(context.packageName)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK),
        )
        device.resource(ID_PASUK_TEXT, STARTUP_TIMEOUT_MS)
    }

    /** Selects the pesukim with these numerals and returns each one as `numeral. displayed text`. */
    private fun selectPesukim(vararg numerals: String): List<String> =
        numerals.mapIndexed { index, numeral ->
        val row = device.pasuk(numeral)
        val line = "$numeral. " + row.text.removePrefix("$numeral ")
        if (index == 0) row.longClick() else row.click()
        assertTrue(
            device.wait(
                Until.hasObject(By.res(AUTOMATION_PACKAGE, ID_SELECTION_COUNT_LABEL).text("${index + 1} פסוקים נבחרו")),
                TIMEOUT_MS,
            ) == true,
        )
        line
        }

    private fun showOfflineArticle(cache: ArticleContentCache) {
        val snapshot = GetStarterOperation.StarterSnapshot(
            revision = null,
            authors = listOf(ReaderAuthor(id = 1, articlesCount = 1, details = "", name = "הרב המשתף")),
            articles = listOf(GetStarterOperation.StarterArticle(91_002, 11, 1, null, "מאמר לשיתוף", 0)),
            perekArticlesCounters = emptyList(),
            articleHebrewDateOverrides = emptyList(),
            perekIllustrations = emptyList(),
        )
        val data = ArticleDetailData(snapshot, ArticleRepository(cache) { throw IOException("airplane mode") })
        launchPerek(11)
        val activity = checkNotNull(instrumentation.resumedActivity()) as ComponentActivity
        instrumentation.runOnMainSync {
            activity.setContent {
                BibleOnSiteTheme {
                    Box(Modifier.fillMaxSize().safeDrawingPadding().semantics { testTagsAsResourceId = true }) {
                        ArticleDetailScreen(
                            ShellRoute.ArticleDetail(91_002, 11),
                            data,
                            1f,
                            ArticleDetailActions({}, {}, {}),
                        )
                    }
                }
            }
        }
    }
}

/** Records each chooser intent and answers it in place of the system share sheet. */
private class ShareSheetRecorder : Instrumentation.ActivityMonitor() {
    private val chooser = AtomicReference<Intent?>()

    override fun onStartActivity(intent: Intent): Instrumentation.ActivityResult? {
        if (intent.action != Intent.ACTION_CHOOSER) return null
        chooser.set(intent)
        return Instrumentation.ActivityResult(0, null)
    }

    fun sharedText(): String {
        InstrumentationRegistry.getInstrumentation().waitForIdleSync()
        val send = checkNotNull(chooser.get()) { "No share sheet was requested" }
            .getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
        assertEquals(Intent.ACTION_SEND, send?.action)
        return checkNotNull(send?.getStringExtra(Intent.EXTRA_TEXT))
    }

    fun title(): String? = chooser.get()?.getCharSequenceExtra(Intent.EXTRA_TITLE)?.toString()
}

private fun UiDevice.setAirplaneMode(enabled: Boolean) {
    executeShellCommand("cmd connectivity airplane-mode " + if (enabled) "enable" else "disable")
}

private fun UiDevice.resource(name: String, timeoutMs: Long = TIMEOUT_MS): UiObject2 =
    checkNotNull(wait(Until.findObject(By.res(AUTOMATION_PACKAGE, name)), timeoutMs)) { "Missing resource $name" }

private fun UiDevice.label(text: String): UiObject2 =
    checkNotNull(wait(Until.findObject(By.text(text)), TIMEOUT_MS)) { "Missing text $text" }

private fun UiDevice.pasuk(numeral: String): UiObject2 = checkNotNull(
    wait(Until.findObject(By.res(AUTOMATION_PACKAGE, ID_PASUK_TEXT).textStartsWith("$numeral ")), TIMEOUT_MS),
) { "Missing pasuk $numeral" }

private fun Instrumentation.clipboardText(): String {
    var text = ""
    runOnMainSync {
        val clipboard = targetContext.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        text = clipboard.primaryClip?.getItemAt(0)?.text?.toString().orEmpty()
    }
    return text
}

private const val AUTOMATION_PACKAGE = "com.tanah.daily929"
private const val ID_SELECTION_COUNT_LABEL = "SelectionCountLabel"
private const val TWO_PASUK_PEREK_ID = 684
private const val STARTUP_TIMEOUT_MS = 30_000L
private const val TIMEOUT_MS = 5_000L
