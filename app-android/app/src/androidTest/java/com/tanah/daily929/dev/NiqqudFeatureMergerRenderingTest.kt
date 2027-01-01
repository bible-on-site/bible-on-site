package com.tanah.daily929.dev

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.text.SpannableString
import android.text.Spanned
import android.text.StaticLayout
import android.text.TextDirectionHeuristics
import android.text.TextPaint
import android.text.style.MetricAffectingSpan
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.tanah.daily929.dev.content.AndroidContentDatabaseFactory
import com.tanah.daily929.dev.content.BundledContentDatabaseContracts
import com.tanah.daily929.dev.content.ContentDatabaseOpenResult
import com.tanah.daily929.dev.reader.data.NiqqudFeature
import com.tanah.daily929.dev.reader.data.PesukimLoader
import com.tanah.daily929.dev.reader.text.DivineNameMaskingOptions
import com.tanah.daily929.dev.reader.text.NiqqudFeatureMerger
import com.tanah.daily929.dev.reader.text.PasukDisplayInputs
import com.tanah.daily929.dev.reader.text.PasukDisplaySpans
import com.tanah.daily929.dev.reader.text.TaamimMode
import com.tanah.daily929.dev.shell.theme.AlHeperekFace
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Verifies that coalesced OpenType runs still activate Al Heperek shaping on Android. */
@RunWith(AndroidJUnit4::class)
class NiqqudFeatureMergerRenderingTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext

    /** One wider feature run keeps the substituted mobile-sheva and strong-dagesh glyphs. */
    @Test
    fun mergedRunKeepsFeatureShaping() {
        val text = "וְ לחם בָּ"
        val secondStart = text.indexOf("בָּ")
        val fragmented = listOf(
            NiqqudFeature(0, 2, "'ss04'"),
            NiqqudFeature(secondStart, secondStart + 3, "'ss05'"),
        )
        val merged = NiqqudFeatureMerger.merge(text, fragmented)
        val mergedRender = render(text, merged)

        assertEquals(1, merged.size)
        assertTrue(
            "the merged feature run changed the fragmented rendering",
            mergedRender.bitmap.sameAs(render(text, fragmented).bitmap),
        )
        assertFalse(
            "the merged feature run rendered like ordinary text",
            mergedRender.bitmap.sameAs(render(text, emptyList()).bitmap),
        )
    }

    /** A real feature-dense pasuk keeps its line height and feature shaping after coalescing. */
    @Test
    fun realPasukMergedRunsKeepLineHeightAndFeatureShaping() {
        val (text, fragmented) = loadGenesisFeatureRun()
        val merged = NiqqudFeatureMerger.merge(text, fragmented)
        val fragmentedRender = render(text, fragmented)
        val mergedRender = render(text, merged)

        assertTrue("the real pasuk did not exercise multiple feature runs", fragmented.size >= 3)
        assertTrue("the real pasuk did not coalesce any feature runs", merged.size < fragmented.size)
        assertEquals(
            "coalescing changed the real pasuk line breaking",
            fragmentedRender.lineCount,
            mergedRender.lineCount,
        )
        assertEquals(
            "coalescing changed the real pasuk line height",
            fragmentedRender.bitmap.height,
            mergedRender.bitmap.height,
        )
        assertFalse(
            "the merged real pasuk rendered like ordinary text",
            mergedRender.bitmap.sameAs(render(text, emptyList()).bitmap),
        )
    }

    /** Loads Bereshit 1:1 through the product pipeline and flattens its spans like the renderers do. */
    private fun loadGenesisFeatureRun(): Pair<String, List<NiqqudFeature>> {
        val sourceVersion = "${BuildConfig.VERSION_NAME}+${BuildConfig.VERSION_CODE}"
        val bundled = AndroidContentDatabaseFactory.create(
            context,
            BundledContentDatabaseContracts.TANAH_VIEW,
            sourceVersion,
        )
        val opened = bundled.open()
        check(opened is ContentDatabaseOpenResult.Ready) { "packaged database unavailable" }
        return opened.database.use { database ->
            val pasuk = PesukimLoader.load(database, GENESIS_PEREK_ID, context.assets).first()
            val inputs = PasukDisplayInputs(DivineNameMaskingOptions.DISABLED, null, TaamimMode.MESHULAV)
            val text = StringBuilder()
            val features = mutableListOf<NiqqudFeature>()
            for (span in PasukDisplaySpans.build(pasuk, inputs)) {
                val offset = text.length
                text.append(span.text)
                features += span.features.map { it.shifted(offset) }
            }
            text.toString() to features
        }
    }

    private fun render(text: String, features: List<NiqqudFeature>): RenderedText {
        val paint = TextPaint().apply {
            typeface = AlHeperekFace.Regular.load(context)
            textSize = TEXT_SIZE_PX
            isAntiAlias = true
        }
        val spannable = SpannableString(text)
        for (feature in features) {
            spannable.setSpan(
                TestNiqqudSpan(feature.settings),
                feature.start,
                feature.end,
                Spanned.SPAN_EXCLUSIVE_EXCLUSIVE,
            )
        }
        val layout = StaticLayout.Builder.obtain(spannable, 0, spannable.length, paint, WIDTH_PX)
            .setTextDirection(TextDirectionHeuristics.RTL)
            .setIncludePad(false)
            .build()
        val bitmap = Bitmap.createBitmap(WIDTH_PX, layout.height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        canvas.drawColor(Color.WHITE)
        layout.draw(canvas)
        return RenderedText(bitmap, layout.lineCount)
    }

    private class RenderedText(val bitmap: Bitmap, val lineCount: Int)

    /** Test-local copy keeps the span independent from production coalescing. */
    private class TestNiqqudSpan(private val settings: String) : MetricAffectingSpan() {
        override fun updateDrawState(textPaint: TextPaint) {
            textPaint.fontFeatureSettings = settings
        }

        override fun updateMeasureState(textPaint: TextPaint) = updateDrawState(textPaint)
    }

    private companion object {
        const val GENESIS_PEREK_ID = 1
        const val TEXT_SIZE_PX = 34f
        const val WIDTH_PX = 1_000
    }
}
