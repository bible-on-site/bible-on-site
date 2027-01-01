package com.tanah.daily929.dev

import android.content.res.Resources
import android.graphics.drawable.ColorDrawable
import android.graphics.text.LineBreaker
import android.text.Spanned
import android.text.TextPaint
import android.text.style.BackgroundColorSpan
import android.text.style.ForegroundColorSpan
import android.util.TypedValue
import android.view.View
import android.widget.ImageButton
import android.widget.TextView
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Until
import androidx.test.uiautomator.waitForStableInActiveWindow
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.data.PasukSegment
import com.tanah.daily929.dev.reader.text.DivineNameMaskingOptions
import com.tanah.daily929.dev.reader.text.PasukDisplayInputs
import com.tanah.daily929.dev.reader.text.TaamimMode
import com.tanah.daily929.dev.reader.ui.PasukRenderStyle
import com.tanah.daily929.dev.reader.ui.PasukTextRenderer
import com.tanah.daily929.dev.reader.ui.PerekReaderController
import com.tanah.daily929.dev.reader.ui.PerekReaderSurface
import com.tanah.daily929.dev.reader.ui.ReaderTheme
import com.tanah.daily929.dev.shell.theme.AlHeperekEmphasisSpan
import com.tanah.daily929.dev.shell.theme.AlHeperekFace
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import kotlin.math.abs

/** Exercises live scripture typography, palette, and accessibility in the product reader. */
@RunWith(AndroidJUnit4::class)
class TextDisplayParityUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val harness = AdaptiveDeviceHarness(instrumentation)
    private val device = harness.device

    /** Launches a fixed perek in the native shell. */
    @Before
    fun openReader() {
        harness.assumeProductShellLane()
        harness.launchReader()
        awaitDisplayedChapter(FIRST_CHAPTER)
    }

    /** Golden segment rows project ktiv, bracketed qri, inline parsha markers, and numerals end to end. */
    @Test
    fun canonicalSegmentsParagraphMarkersAndQriRenderInRows() {
        val initialSurface = checkNotNull(instrumentation.awaitReaderSurface(ADAPTIVE_CONTENT_TIMEOUT_MS))
        val preferences = initialSurface.preferences
        val maskingWasEnabled = preferences.divineNameMaskingEnabled
        val previousTaamimMode = preferences.taamimMode
        try {
            instrumentation.runOnMainSync {
                preferences.divineNameMaskingEnabled = false
                preferences.taamimMode = AppPreferences.TAAMIM_MESHULAV
            }

            harness.launchReader(1)
            awaitDisplayedChapter("בראשית א")
            val genesisSurface = checkNotNull(instrumentation.awaitReaderSurface(ADAPTIVE_CONTENT_TIMEOUT_MS))
            val paragraph = instrumentation.onMain {
                val pasuk = loadedPasuk(genesisSurface, 1, 5)
                val row = checkNotNull(genesisSurface.pasukRow(5))
                assertEquals(expectedRowText(pasuk, "ה"), row.text.toString())
                row.text as Spanned
            }
            val parshaMarker = paragraph.indexOf("{פ}")
            assertTrue("parsha marker missing", parshaMarker >= 0)
            val markerEmphasis = paragraph.getSpans(
                parshaMarker,
                parshaMarker + 3,
                AlHeperekEmphasisSpan::class.java,
            )
            assertTrue("parsha marker does not use the bundled emphasis face", markerEmphasis.isNotEmpty())
            assertTrue(
                "parsha marker is not tinted as masora furniture",
                paragraph.getSpans(parshaMarker, parshaMarker + 3, ForegroundColorSpan::class.java).isNotEmpty(),
            )
            val markerPaint = TextPaint()
            markerEmphasis.first().updateMeasureState(markerPaint)
            assertEquals(AlHeperekFace.Bold.load(harness.context), markerPaint.typeface)

            harness.launchReader(8)
            awaitDisplayedChapter("בראשית ח")
            val qriSurface = checkNotNull(instrumentation.awaitReaderSurface(ADAPTIVE_CONTENT_TIMEOUT_MS))
            val qriRow = instrumentation.onMain {
                val pasuk = loadedPasuk(qriSurface, 8, 17)
                val row = checkNotNull(qriSurface.pasukRow(17))
                assertEquals(expectedRowText(pasuk, "יז"), row.text.toString())
                row.text as Spanned
            }
            val qriOpen = qriRow.indexOf("(קְרִי:")
            assertTrue("bracketed qri missing", qriOpen >= 0)
            assertTrue(
                "qri bracket is not tinted separately",
                qriRow.getSpans(qriOpen, qriOpen + 1, ForegroundColorSpan::class.java).isNotEmpty(),
            )
            val numeralEmphasis = qriRow.getSpans(0, 3, AlHeperekEmphasisSpan::class.java)
            assertTrue("pasuk numeral does not use the bundled emphasis face", numeralEmphasis.isNotEmpty())
        } finally {
            instrumentation.runOnMainSync {
                preferences.divineNameMaskingEnabled = maskingWasEnabled
                preferences.taamimMode = previousTaamimMode
            }
        }
    }

    /** A short final line is right-aligned even under an English system locale. */
    @Test
    fun englishSystemLocaleKeepsJustifiedScriptureRightAligned() {
        val systemLocale = Resources.getSystem().configuration.locales[0]
        assumeTrue(
            "Requires an English system locale; was ${systemLocale.toLanguageTag()}",
            systemLocale.language == "en",
        )
        val surface = checkNotNull(instrumentation.awaitReaderSurface(ADAPTIVE_CONTENT_TIMEOUT_MS))
        instrumentation.runOnMainSync {
            val scripture = checkNotNull(surface.scriptureRow())
            val layout = checkNotNull(scripture.layout)
            val lastLine = layout.lineCount - 1
            assertEquals(View.TEXT_DIRECTION_RTL, scripture.textDirection)
            assertEquals(AlHeperekFace.Regular.load(surface.context), scripture.typeface)
            assertEquals(LineBreaker.JUSTIFICATION_MODE_INTER_WORD, scripture.justificationMode)
            assertEquals(-1, layout.getParagraphDirection(lastLine))
            assertEquals(layout.width.toFloat(), layout.getLineRight(lastLine), 1f)
            assertTrue("Expected an unfilled final line", layout.getLineLeft(lastLine) > 1f)
        }
    }

    /** Native reader rows use the combined category and master scale when bound to a chapter. */
    @Test
    fun chapterTurnsBindScriptureAtTheCombinedMasterAndCategorySize() {
        val surface = checkNotNull(instrumentation.awaitReaderSurface(ADAPTIVE_CONTENT_TIMEOUT_MS))
        val preferences = surface.preferences
        val previousMaster = preferences.fontFactor
        val previousCategory = preferences.pasukFontPercent
        try {
            instrumentation.runOnMainSync {
                preferences.fontFactor = 1.25
                preferences.pasukFontPercent = 120.0
            }
            harness.clickResource(NEXT_BUTTON)
            awaitDisplayedChapter(NEXT_CHAPTER)
            instrumentation.runOnMainSync {
                val scripture = checkNotNull(surface.scriptureRow())
                assertEquals(scripture.scaledPixels(SCALED_SCRIPTURE_SP), scripture.textSize, 0.1f)
            }
        } finally {
            instrumentation.runOnMainSync {
                preferences.fontFactor = previousMaster
                preferences.pasukFontPercent = previousCategory
            }
        }
    }

    /** A size change repaints the open perek and its recycled neighbours without any navigation. */
    @Test
    fun fontSizeChangesRepaintTheOpenAndRecycledChaptersLive() {
        val surface = checkNotNull(instrumentation.awaitReaderSurface(ADAPTIVE_CONTENT_TIMEOUT_MS))
        val preferences = surface.preferences
        val previousMaster = preferences.fontFactor
        val previousCategory = preferences.pasukFontPercent
        try {
            instrumentation.runOnMainSync {
                preferences.fontFactor = 1.0
                preferences.pasukFontPercent = 100.0
            }
            for ((master, category, expectedSp) in listOf(
                Triple(1.25, 100.0, MASTER_SCALED_SCRIPTURE_SP),
                Triple(1.25, 120.0, SCALED_SCRIPTURE_SP),
            )) {
                instrumentation.runOnMainSync {
                    preferences.fontFactor = master
                    preferences.pasukFontPercent = category
                }
                instrumentation.await("open and recycled rows repainted at $expectedSp sp") {
                    listOf(ADAPTIVE_TEST_PEREK_ID, ADAPTIVE_TEST_PEREK_ID + 1).all { perekId ->
                        val row = surface.carousel.pageAt(perekId)?.findViewById<TextView>(R.id.PasukText)
                        row != null && abs(row.textSize - row.scaledPixels(expectedSp)) <= 0.1f
                    }
                }
                awaitDisplayedChapter(FIRST_CHAPTER)
            }
        } finally {
            instrumentation.runOnMainSync {
                preferences.fontFactor = previousMaster
                preferences.pasukFontPercent = previousCategory
            }
        }
    }

    /** Adding letter spacing does not move the recitation highlight onto an identical neighboring word. */
    @Test
    fun letterSpacingLeavesTheRecitingWordRangeIntact() {
        instrumentation.runOnMainSync {
            val row = TextView(harness.context)
            val word = "הָאָֽרֶץ"
            val segments = List(2) { PasukSegment(PasukSegment.Type.QRI, word, null) }
            val pasuk = Pasuk(11, 1, "$word $word", segments)
            val inputs = PasukDisplayInputs(DivineNameMaskingOptions.DISABLED, null, TaamimMode.MESHULAV)
            val style = PasukRenderStyle(
                18f,
                14f,
                showMarker = true,
                selected = false,
                emphasis = PasukRenderStyle.Emphasis(recitingSegment = 2),
            )
            for (spacing in listOf(0.0, 2.0)) {
                PasukTextRenderer.applyScriptureTypography(row, style.fontSizeSp, spacing)
                val text = PasukTextRenderer.render(row.context, pasuk, inputs, style)
                row.text = text
                val highlight = text.getSpans(0, text.length, BackgroundColorSpan::class.java).single()
                assertEquals((spacing / style.fontSizeSp).toFloat(), row.letterSpacing, 0.001f)
                assertEquals(text.lastIndexOf(word), text.getSpanStart(highlight))
                assertEquals(text.length, text.getSpanEnd(highlight))
            }
        }
    }

    /** System theme changes repaint the current scripture and its chrome in place, in both directions. */
    @Test
    fun systemNightModeRepaintsOpenReaderWithoutRecreation() {
        val activity = checkNotNull(instrumentation.resumedActivity())
        val surface = checkNotNull(instrumentation.awaitReaderSurface(ADAPTIVE_CONTENT_TIMEOUT_MS))
        val previous = device.executeShellCommand("cmd uimode night").trim().substringAfterLast(' ')
        try {
            for (dark in listOf(false, true, false)) {
                val mode = if (dark) "yes" else "no"
                device.executeShellCommand("cmd uimode night $mode")
                assertTrue(
                    "The open reader did not repaint in $mode night mode",
                    device.wait({
                        var matches = false
                        instrumentation.runOnMainSync {
                            matches = surface.hasReadingPalette(dark)
                        }
                        matches
                    }, ADAPTIVE_CONTENT_TIMEOUT_MS),
                )
                assertSame(activity, instrumentation.resumedActivity())
                awaitDisplayedChapter(FIRST_CHAPTER)
            }
        } finally {
            device.executeShellCommand("cmd uimode night $previous")
        }
    }

    /** The chapter step buttons expose Hebrew names and only the displayed chapter is accessible. */
    @Test
    fun accessibilityFollowsTheDisplayedChapter() {
        val surface = checkNotNull(instrumentation.awaitReaderSurface(ADAPTIVE_CONTENT_TIMEOUT_MS))
        instrumentation.runOnMainSync {
            val adjacent = checkNotNull(surface.carousel.pageAt(ADAPTIVE_TEST_PEREK_ID + 1))
            assertEquals(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS, adjacent.importantForAccessibility)
        }
        assertChapterAccessibility(FIRST_CHAPTER, NEXT_CHAPTER)
        val next = checkNotNull(device.findObject(readerId(NEXT_BUTTON)))
        assertEquals("הפרק הבא", next.contentDescription)
        assertEquals(ImageButton::class.java.name, next.className)
        assertTrue(next.isClickable)
        next.click()
        awaitDisplayedChapter(NEXT_CHAPTER)
        assertChapterAccessibility(NEXT_CHAPTER, FIRST_CHAPTER)
        val previous = checkNotNull(device.findObject(readerId("PrevPerekButton")))
        assertEquals("הפרק הקודם", previous.contentDescription)
        assertEquals(ImageButton::class.java.name, previous.className)
        assertTrue(previous.isClickable)
        previous.click()
        awaitDisplayedChapter(FIRST_CHAPTER)
        assertChapterAccessibility(FIRST_CHAPTER, NEXT_CHAPTER)
    }

    private fun awaitDisplayedChapter(source: String) {
        assertTrue(device.wait(Until.hasObject(readerId(HEADER).text(source)), ADAPTIVE_CONTENT_TIMEOUT_MS))
        assertFalse(device.waitForStableInActiveWindow(requireStableScreenshot = false).isTimeout)
    }

    private fun assertChapterAccessibility(displayed: String, offscreen: String) {
        assertEquals(listOf(displayed), device.findObjects(readerId(HEADER)).map { it.text })
        assertFalse("Off-screen chapter $offscreen is accessible", device.hasObject(readerId(HEADER).text(offscreen)))
    }
}

private fun readerId(name: String) = By.res(ADAPTIVE_AUTOMATION_PACKAGE, name)

/** Reads one already-loaded pasuk from the product pipeline for black-box row comparison. */
private fun loadedPasuk(surface: PerekReaderSurface, perekId: Int, pasukNum: Int): Pasuk {
    val loaded = surface.controller.loads.loadState(perekId) as? PerekReaderController.LoadState.Loaded
        ?: error("Perek $perekId was not loaded")
    return checkNotNull(loaded.payload.pesukim.firstOrNull { it.pasukNum == pasukNum }) {
        "Pasuk $pasukNum missing from loaded perek $perekId"
    }
}

/** Builds the documented row projection independently from the renderer under test. */
private fun expectedRowText(pasuk: Pasuk, numeral: String): String {
    val body = StringBuilder()
    pasuk.segments.forEachIndexed { index, segment ->
        val displayValue = segment.reading?.text ?: segment.value
        when (segment.type) {
            PasukSegment.Type.KTIV -> body.append(displayValue)
            PasukSegment.Type.QRI -> if (segment.pairedOffset != null) {
                body.append("(קְרִי: ").append(displayValue).append(')')
            } else {
                body.append(displayValue)
            }
            PasukSegment.Type.PTUHA -> body.append(" {פ} ")
            PasukSegment.Type.STUMA -> body.append(" {ס} ")
        }
        val isLast = index == pasuk.segments.size - 1
        val carriesOwnSpacing = segment.type == PasukSegment.Type.PTUHA || segment.type == PasukSegment.Type.STUMA
        val joinedToNextSegment = !isLast && !carriesOwnSpacing
        val textNeedsTrailingSpace = displayValue.isNotEmpty() && !displayValue.endsWith('־')
        if (joinedToNextSegment && textNeedsTrailingSpace) {
            body.append(' ')
        }
    }
    return "$numeral $body"
}

private fun PerekReaderSurface.pasukRow(pasukNum: Int): TextView? =
    carousel.currentPage()?.findInTree<TextView> {
        it.id == R.id.PasukText && it.tag as? Int == pasukNum
    }

private fun View.scaledPixels(sp: Float): Float =
    TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, sp, resources.displayMetrics)

private fun PerekReaderSurface.scriptureRow(): TextView? = carousel.currentPage()?.findViewById(R.id.PasukText)

private fun PerekReaderSurface.hasReadingPalette(dark: Boolean): Boolean {
    val dock = findViewById<View>(R.id.ReaderBottomBarSurface)
    return (background as? ColorDrawable)?.color == ReaderTheme.pageBackground(dark) &&
        (dock.background as? ColorDrawable)?.color == ReaderTheme.chromeBackground(dark) &&
        scriptureRow()?.currentTextColor == ReaderTheme.bodyInk(dark)
}

private const val FIRST_CHAPTER = "בראשית יא"
private const val NEXT_CHAPTER = "בראשית יב"
private const val NEXT_BUTTON = "NextPerekButton"
private const val HEADER = "PerekHeader"
private const val SCALED_SCRIPTURE_SP = 27f
private const val MASTER_SCALED_SCRIPTURE_SP = 22.5f
