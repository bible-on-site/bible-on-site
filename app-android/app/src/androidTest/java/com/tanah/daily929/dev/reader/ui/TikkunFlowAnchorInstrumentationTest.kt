package com.tanah.daily929.dev.reader.ui

import android.view.View.MeasureSpec
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.tanah.daily929.dev.reader.model.PasukAnchorProgression
import com.tanah.daily929.dev.reader.text.TikkunWord
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Device-layout coverage for canonical scripture-word anchors in the continuous tikkun flow. */
@RunWith(AndroidJUnit4::class)
class TikkunFlowAnchorInstrumentationTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()

    /** Top, middle, and bottom scripture words remain exactly addressable after the flow rewraps. */
    @Test
    fun canonicalWordsRestoreExactlyAcrossRewrap() = onMain {
        val flow = TikkunFlowView(instrumentation.targetContext)
        flow.render(fixtureWords(), marksHidden = false, fontFactor = 1.0)
        measure(flow, WIDE_WIDTH_PX)
        val anchors = listOf(0, WORD_COUNT / 2, WORD_COUNT - 1).map { unitIndex ->
            PasukAnchorProgression.measuredFractionMilli(0, unitIndex, listOf(WORD_COUNT))
        }

        measure(flow, NARROW_WIDTH_PX)

        for (fraction in anchors) {
            val target = flow.scrollTargetPasuk(PASUK_NUM, fraction)
            assertNotNull("no rewrapped tikkun target for fraction $fraction", target)
            val measuredTarget = checkNotNull(target)
            val anchor = flow.anchorAt(measuredTarget.topPx + measuredTarget.heightPx * LINE_EDGE_FRACTION)
            assertEquals(PASUK_NUM, anchor?.pasukNum)
            assertEquals(fraction, anchor?.intraPasukFractionMilli)
        }
    }

    /** A whole-pasuk target begins at its inline marker rather than below it after a wrap. */
    @Test
    fun wholePasukLandingIncludesMarkerLine() = onMain {
        val flow = TikkunFlowView(instrumentation.targetContext)
        flow.render(fixtureWords(), marksHidden = false, fontFactor = 1.0)
        measure(flow, MARKER_WRAP_WIDTH_PX)
        val wholeTarget = checkNotNull(flow.scrollTargetPasuk(PASUK_NUM, fractionMilli = null))
        val firstFraction = PasukAnchorProgression.measuredFractionMilli(0, 0, listOf(WORD_COUNT))
        val firstWordTarget = checkNotNull(flow.scrollTargetPasuk(PASUK_NUM, firstFraction))

        assertTrue(
            "whole-pasuk top ${wholeTarget.topPx} must precede first-word top ${firstWordTarget.topPx}",
            wholeTarget.topPx < firstWordTarget.topPx,
        )
    }

    /** Intentional trailing whitespace keeps the end of the last realized pasuk as its anchor. */
    @Test
    fun trailingWhitespaceAnchorsAtTheFinalScriptureWord() = onMain {
        val flow = TikkunFlowView(instrumentation.targetContext)
        flow.render(fixtureWords(), marksHidden = false, fontFactor = 1.0)
        measure(flow, NARROW_WIDTH_PX)
        val bottomFraction = PasukAnchorProgression.measuredFractionMilli(0, WORD_COUNT - 1, listOf(WORD_COUNT))
        val bottomTarget = checkNotNull(flow.scrollTargetPasuk(PASUK_NUM, bottomFraction))

        val anchor = flow.anchorAt(bottomTarget.topPx + bottomTarget.heightPx + flow.readingEndPx())

        assertEquals(PASUK_NUM, anchor?.pasukNum)
        assertEquals(bottomFraction, anchor?.intraPasukFractionMilli)
    }

    private fun measure(flow: TikkunFlowView, widthPx: Int) {
        flow.measure(
            MeasureSpec.makeMeasureSpec(widthPx, MeasureSpec.EXACTLY),
            MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED),
        )
        flow.layout(0, 0, widthPx, flow.measuredHeight)
    }

    private fun fixtureWords(): List<TikkunWord> = listOf(
        TikkunWord("א", color = null, fontSizeScale = MARKER_FONT_SCALE, bold = true),
    ) + (1..WORD_COUNT).map {
        TikkunWord(FIXTURE_WORD, color = null, fontSizeScale = 1f, bold = false, pasukNum = PASUK_NUM)
    }

    private fun <T> onMain(block: () -> T): T {
        var result: Result<T>? = null
        instrumentation.runOnMainSync {
            result = runCatching(block)
        }
        return checkNotNull(result).getOrThrow()
    }

    private companion object {
        private const val PASUK_NUM = 1
        private const val WORD_COUNT = 30
        private const val FIXTURE_WORD = "אבגדהוזחטיכלבמנעםספראבגדהוזחטי"
        private const val WIDE_WIDTH_PX = 760
        private const val NARROW_WIDTH_PX = 260
        private const val MARKER_WRAP_WIDTH_PX = 160
        private const val MARKER_FONT_SCALE = 0.8f
        private const val LINE_EDGE_FRACTION = 0.1f
    }
}
