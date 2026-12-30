package com.tanah.daily929.dev

import android.graphics.Typeface
import android.text.Spanned
import android.text.TextPaint
import android.text.style.TypefaceSpan
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.text.DivineNameMaskingOptions
import com.tanah.daily929.dev.reader.text.PasukDisplayInputs
import com.tanah.daily929.dev.reader.text.TaamimMode
import com.tanah.daily929.dev.reader.ui.PasukRenderStyle
import com.tanah.daily929.dev.reader.ui.PasukTextRenderer
import com.tanah.daily929.dev.reader.illustrations.PerekIllustrationGalleryView
import com.tanah.daily929.dev.reader.ui.perushim.CommentaryHtmlRenderer
import com.tanah.daily929.dev.shell.theme.AlHeperekEmphasisSpan
import com.tanah.daily929.dev.shell.theme.AlHeperekFace
import com.tanah.daily929.dev.shell.theme.alHeperekTextView
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** On-device typeface and span checks against the installed package. */
@RunWith(AndroidJUnit4::class)
class AlHeperekRenderingTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext

    /** All three distinct TTFs can be loaded into a platform TextView. */
    @Test
    fun viewLoadsEachBundledFace() {
        val faces = AlHeperekFace.entries.map { face ->
            alHeperekTextView(context, face).typeface.also {
                assertEquals(Typeface.createFromAsset(context.assets, face.assetPath), it)
                assertNotEquals(Typeface.DEFAULT, it)
            }
        }
        assertEquals(faces.size, faces.toSet().size)
        assertEquals(faces.first(), alHeperekTextView(context).typeface)
    }

    /** Reading text is Regular, and the numeral does not use synthetic Bold. */
    @Test
    fun pasukUsesRegularTextAndAnActualBoldNumeralFace() {
        val textView = alHeperekTextView(context, AlHeperekFace.SemiBold)
        PasukTextRenderer.applyScriptureTypography(textView, 18f, 0.0)
        assertEquals(AlHeperekFace.Regular.load(context), textView.typeface)

        val text = PasukTextRenderer.render(
            context,
            Pasuk(1, 1, "", emptyList()),
            PasukDisplayInputs(DivineNameMaskingOptions.DISABLED, null, TaamimMode.MESHULAV),
            PasukRenderStyle(18f, 14f, showMarker = true, selected = false),
        )
        val marker = text.getSpans(0, text.length, AlHeperekEmphasisSpan::class.java).single()
        val paint = TextPaint().apply { typeface = textView.typeface }
        marker.updateMeasureState(paint)
        assertEquals(AlHeperekFace.Bold.load(context), paint.typeface)
    }

    /** Gallery metadata uses bundled Regular, while markdown emphasis resolves to bundled Bold. */
    @Test
    fun galleryCaptionEmphasisUsesBundledBoldFace() {
        try {
            publishPerekIllustrationFixture(count = 1)
            val gallery = PerekIllustrationGalleryView(context)
            gallery.bind(11)
            val caption = checkNotNull(gallery.findViewById<android.widget.TextView>(R.id.PerekIllustrationCaption))
            val position = checkNotNull(gallery.findViewById<android.widget.TextView>(R.id.PerekIllustrationPosition))
            instrumentation.await("gallery fixture caption") { caption.text.isNotBlank() }
            assertEquals(AlHeperekFace.Regular.load(context), caption.typeface)
            assertEquals(AlHeperekFace.Regular.load(context), position.typeface)

            val text = caption.text as Spanned
            val emphasis = text.getSpans(0, text.length, AlHeperekEmphasisSpan::class.java).single()
            val paint = TextPaint().apply { typeface = caption.typeface }
            emphasis.updateMeasureState(paint)
            assertEquals(AlHeperekFace.Bold.load(context), paint.typeface)
        } finally {
            resetPerekIllustrationStore()
        }
    }

    /** HTML emphasis is retained without a font-family override. */
    @Test
    fun commentaryKeepsEmphasisWithoutSwitchingToMonospace() {
        val text = CommentaryHtmlRenderer.render(context, "<tt><b><i>טקסט</i></b></tt>", {}) as Spanned
        assertEquals("טקסט", text.toString())
        assertTrue(text.getSpans(0, text.length, TypefaceSpan::class.java).isEmpty())
        val paint = TextPaint().apply { typeface = AlHeperekFace.Regular.load(context) }
        for (span in text.getSpans(0, text.length, AlHeperekEmphasisSpan::class.java)) {
            span.updateDrawState(paint)
        }
        assertEquals(AlHeperekFace.Bold.load(context), paint.typeface)
        assertTrue(paint.textSkewX < 0f)
        assertEquals("", CommentaryHtmlRenderer.render(context, "", {}).toString())
    }
}
