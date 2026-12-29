package com.tanah.daily929.dev

import android.graphics.Paint
import android.os.Handler
import android.os.Looper
import android.text.StaticLayout
import android.text.TextPaint
import android.widget.LinearLayout
import android.widget.TextView
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.UiDevice
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.data.PasukSegment
import com.tanah.daily929.dev.reader.perushim.PerushNoteDisplay
import com.tanah.daily929.dev.reader.perushim.PerushNoteRecord
import com.tanah.daily929.dev.reader.text.DivineNameMaskingOptions
import com.tanah.daily929.dev.reader.text.PasukDisplayInputs
import com.tanah.daily929.dev.reader.text.TaamimMode
import com.tanah.daily929.dev.reader.ui.PerekPageContentView
import com.tanah.daily929.dev.reader.ui.PerekReaderController
import com.tanah.daily929.dev.reader.ui.PerekReaderSurface
import com.tanah.daily929.dev.reader.ui.ReaderTheme
import com.tanah.daily929.dev.reader.ui.TikkunFlowView
import com.tanah.daily929.dev.reader.ui.perushim.FocusedPasukOverlayView
import com.tanah.daily929.dev.reader.ui.perushim.FocusedPasukRuntime
import com.tanah.daily929.dev.reader.ui.perushim.FocusedPasukTypography
import com.tanah.daily929.dev.reader.ui.perushim.InlinePerushimBlockView
import com.tanah.daily929.dev.shell.theme.AlHeperekFace
import java.util.concurrent.Executor
import java.util.concurrent.atomic.AtomicReference
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Device coverage of scripture/commentary typefaces, live scales, Latin fallback, and theme repaints. */
@RunWith(AndroidJUnit4::class)
class ReaderTypographyAndThemeUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val harness = AdaptiveDeviceHarness(instrumentation)
    private val device = harness.device

    /** The focused pasuk and every focused commentary row repaint immediately with their independent scales. */
    @Test
    fun focusedPasukTypographyChangesRepaintScriptureAndCommentaryLive() {
        harness.assumeProductShellLane()
        val context = instrumentation.targetContext
        val pasuk = Pasuk(
            1, 1, "בראשית ברא",
            listOf(PasukSegment(PasukSegment.Type.QRI, "בראשית ברא", null)),
        )
        val display = PerushNoteDisplay(
            perushName = "רשי",
            perushId = 10,
            noteRecords = listOf(PerushNoteRecord(10, 1, 0, "<p>פירוש בדיקה</p>")),
        )
        val handler = Handler(Looper.getMainLooper())
        val runtime = FocusedPasukRuntime(
            perushimProvider = { listOf(display) },
            loadExecutor = Executor { it.run() },
            mainHandler = handler,
            linkHandler = {},
            onPlayPasuk = {},
            onPlayWord = { _, _ -> },
        )
        val overlay = AtomicReference<FocusedPasukOverlayView>()
        instrumentation.runOnMainSync {
            overlay.set(FocusedPasukOverlayView(context, runtime).apply {
                show(pasuk, "בראשית א", typography(pasukScale = 1.0, commentaryScale = 1.0))
            })
        }
        instrumentation.await("initial focused commentary") {
            focusedCommentary(overlay.get())?.text?.contains("פירוש בדיקה") == true
        }

        val initial = instrumentation.onMain {
            val current = overlay.get()
            FocusedSizes(
                pasuk = current.findViewById<TextView>(R.id.FocusedPasukText).textSize,
                content = checkNotNull(focusedCommentary(current)).textSize,
            )
        }
        instrumentation.runOnMainSync {
            overlay.get().refreshPresentation(typography(pasukScale = 1.25, commentaryScale = 1.5))
        }
        instrumentation.await("scaled focused commentary") {
            val content = focusedCommentary(overlay.get()) ?: return@await false
            content.text.contains("פירוש בדיקה") && content.textSize > initial.content
        }

        instrumentation.runOnMainSync {
            val current = overlay.get()
            val pasukView = current.findViewById<TextView>(R.id.FocusedPasukText)
            val content = checkNotNull(focusedCommentary(current))
            assertEquals(initial.pasuk * 1.25f, pasukView.textSize, 0.5f)
            assertEquals(initial.content * 1.5f, content.textSize, 0.5f)
            assertEquals(AlHeperekFace.Regular.load(context), pasukView.typeface)
            assertEquals(AlHeperekFace.Regular.load(context), content.typeface)
        }
    }

    /** Latin letters in bundled-face layouts resolve to distinct real fallback glyphs rather than missing boxes. */
    @Test
    fun mixedHebrewLatinTextUsesPlatformGlyphFallback() {
        val paint = TextPaint().apply {
            typeface = AlHeperekFace.Regular.load(instrumentation.targetContext)
            textSize = 48f
        }
        val narrow = latinLineWidth("i", paint)
        val wide = latinLineWidth("W", paint)
        assertTrue(
            "Latin fallback did not shape distinct glyphs (i=$narrow, W=$wide)",
            wide > narrow * 1.8f,
        )
        assertTrue("Hebrew did not measure in the bundled face", latinLineWidth("אב", paint) > narrow)
    }

    /** A system dark/light transition recolors an open focused pasuk in the same product activity. */
    @Test
    fun systemNightModeRepaintsFocusedPasukWithoutRecreating() {
        harness.assumeProductShellLane()
        device.withNightMode(initiallyDark = false) {
            harness.launchReader()
            val activity = checkNotNull(instrumentation.resumedActivity())
            val surface = checkNotNull(instrumentation.awaitReaderSurface(ADAPTIVE_CONTENT_TIMEOUT_MS))
            instrumentation.runOnMainSync {
                val loaded = surface.controller.loads.loadState(surface.displayedPerekId)
                    as PerekReaderController.LoadState.Loaded
                surface.perushimChrome.focusedPasuk.open(loaded.payload.pesukim.first(), playPreview = false)
            }
            assertTrue(harness.waitForResource("FocusedPasukText", ADAPTIVE_CONTENT_TIMEOUT_MS))
            val focused = instrumentation.onMain {
                surface.perushimChrome.focusedPasuk.overlay.findViewById<TextView>(R.id.FocusedPasukText)
            }
            instrumentation.await("light focused pasuk") {
                focused.currentTextColor == ReaderTheme.bodyInk(dark = false)
            }

            device.setNightMode(dark = true)
            instrumentation.await("dark focused pasuk") {
                focused.currentTextColor == ReaderTheme.bodyInk(dark = true)
            }
            assertTrue("focused-pasuk activity was recreated entering night mode",
                instrumentation.resumedActivity() === activity)

            device.setNightMode(dark = false)
            instrumentation.await("restored light focused pasuk") {
                focused.currentTextColor == ReaderTheme.bodyInk(dark = false)
            }
            assertTrue("focused-pasuk activity was recreated leaving night mode",
                instrumentation.resumedActivity() === activity)
        }
    }

    /** Tapping the continuous flow toggles marks twice, and leaving tikkun restores marked rows. */
    @Test
    fun tikkunTapTogglesMarksAndExitRestoresMarkedScripture() {
        harness.assumeProductShellLane()
        harness.launchReader()
        val surface = checkNotNull(instrumentation.awaitReaderSurface(ADAPTIVE_CONTENT_TIMEOUT_MS))
        if (instrumentation.onMain { !surface.controller.modes.tikkunKorimEnabled }) {
            instrumentation.runOnMainSync { surface.controller.modes.toggleTikkunKorim() }
        }
        assertTrue(harness.waitForResource(ID_TIKKUN_TEXT, ADAPTIVE_CONTENT_TIMEOUT_MS))
        val flow = instrumentation.onMain { checkNotNull(tikkunFlow(surface)) }
        assertTrue(instrumentation.onMain { !surface.controller.modes.tikkunMarksHidden })

        val bounds = harness.requireBounds(ID_TIKKUN_TEXT, ADAPTIVE_CONTENT_TIMEOUT_MS)
        device.click(bounds.centerX(), bounds.centerY())
        instrumentation.await("tikkun marks hidden") {
            surface.controller.modes.tikkunMarksHidden && flow.renderedMarksHidden
        }
        device.click(bounds.centerX(), bounds.centerY())
        instrumentation.await("tikkun marks restored") {
            !surface.controller.modes.tikkunMarksHidden && !flow.renderedMarksHidden
        }

        instrumentation.runOnMainSync { surface.controller.modes.toggleTikkunKorim() }
        assertTrue(harness.waitForResource(ID_PASUK_TEXT, ADAPTIVE_CONTENT_TIMEOUT_MS))
        assertTrue(instrumentation.onMain {
            !surface.controller.modes.tikkunKorimEnabled && !surface.controller.modes.tikkunMarksHidden
        })
    }

    /** Tikkun canvas measures/paints in bundled faces and recolors live across system night mode. */
    @Test
    fun systemNightModeRepaintsTikkunCanvasWithoutRecreating() {
        harness.assumeProductShellLane()
        device.withNightMode(initiallyDark = false) {
            harness.launchReader()
            val activity = checkNotNull(instrumentation.resumedActivity())
            val surface = checkNotNull(instrumentation.awaitReaderSurface(ADAPTIVE_CONTENT_TIMEOUT_MS))
            val wasEnabled = instrumentation.onMain { surface.controller.modes.tikkunKorimEnabled }
            if (!wasEnabled) {
                instrumentation.runOnMainSync { surface.controller.modes.toggleTikkunKorim() }
            }
            assertTrue(harness.waitForResource(ID_TIKKUN_TEXT, ADAPTIVE_CONTENT_TIMEOUT_MS))
            val flow = instrumentation.onMain { checkNotNull(tikkunFlow(surface)) }
            instrumentation.runOnMainSync {
                assertEquals(AlHeperekFace.Regular.load(surface.context), flow.privateField("regularFace"))
                assertEquals(AlHeperekFace.Bold.load(surface.context), flow.privateField("boldFace"))
            }
            instrumentation.await("light tikkun paint") {
                flow.paint().color == ReaderTheme.bodyInk(dark = false)
            }

            device.setNightMode(dark = true)
            instrumentation.await("dark tikkun paint") {
                flow.paint().color == ReaderTheme.bodyInk(dark = true)
            }
            assertTrue("tikkun activity was recreated entering night mode",
                instrumentation.resumedActivity() === activity)

            device.setNightMode(dark = false)
            instrumentation.await("restored light tikkun paint") {
                flow.paint().color == ReaderTheme.bodyInk(dark = false)
            }
            assertTrue("tikkun activity was recreated leaving night mode",
                instrumentation.resumedActivity() === activity)
            if (!wasEnabled) {
                instrumentation.runOnMainSync { surface.controller.modes.toggleTikkunKorim() }
            }
        }
    }

    private data class FocusedSizes(val pasuk: Float, val content: Float)
}

private fun typography(pasukScale: Double, commentaryScale: Double) = FocusedPasukTypography(
    displayInputs = PasukDisplayInputs(DivineNameMaskingOptions.DISABLED, null, TaamimMode.MESHULAV),
    pasukFontFactor = pasukScale,
    commentaryFontFactor = commentaryScale,
    readingLetterSpacing = 0.0,
)

private fun focusedCommentary(overlay: FocusedPasukOverlayView): TextView? =
    overlay.findInTree<InlinePerushimBlockView> { true }
        ?.let { it.getChildAt(1) as? LinearLayout }
        ?.let { it.getChildAt(1) as? TextView }

private fun latinLineWidth(text: String, paint: TextPaint): Float =
    StaticLayout.Builder.obtain(text, 0, text.length, paint, 1_000).build().getLineWidth(0)

private fun tikkunFlow(surface: PerekReaderSurface): TikkunFlowView? =
    (surface.carousel.currentPage() as? PerekPageContentView)?.findViewById(R.id.TikkunText)

private fun TikkunFlowView.paint(): Paint = privateField("paint")

private fun UiDevice.withNightMode(initiallyDark: Boolean, block: () -> Unit) {
    val initialMode = executeShellCommand("cmd uimode night").substringAfter(':').trim()
    try {
        setNightMode(initiallyDark)
        block()
    } finally {
        executeShellCommand("cmd uimode night $initialMode")
    }
}

private fun UiDevice.setNightMode(dark: Boolean) {
    executeShellCommand("cmd uimode night ${if (dark) "yes" else "no"}")
}

private const val ID_TIKKUN_TEXT = "TikkunText"
