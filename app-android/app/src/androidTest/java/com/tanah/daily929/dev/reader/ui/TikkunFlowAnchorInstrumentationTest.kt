package com.tanah.daily929.dev.reader.ui

import android.view.View.MeasureSpec
import android.widget.LinearLayout
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.tanah.daily929.dev.reader.model.PasukAnchorProgression
import com.tanah.daily929.dev.reader.model.PasukViewportAnchor
import com.tanah.daily929.dev.reader.text.TikkunWord
import com.tanah.daily929.dev.reader.text.TikkunWordStyle
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Device-layout coverage for canonical scripture-segment anchors in the continuous tikkun flow. */
@RunWith(AndroidJUnit4::class)
class TikkunFlowAnchorInstrumentationTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()

    /** Top, middle, and bottom canonical segments remain exactly addressable after the flow rewraps. */
    @Test
    fun canonicalSegmentsRestoreExactlyAcrossRewrap() = onMain {
        val flow = TikkunFlowView(instrumentation.targetContext)
        flow.render(fixtureWords(), marksHidden = false, fontFactor = FRACTIONAL_LINE_FONT_FACTOR)
        measure(flow, WIDE_WIDTH_PX)
        val anchors = listOf(0, WORD_COUNT / 2, WORD_COUNT - 1).map { unitIndex ->
            PasukAnchorProgression.measuredFractionMilli(unitIndex, WORD_COUNT)
        }
        val rowsColumn = LinearLayout(instrumentation.targetContext)
        val column = LinearLayout(instrumentation.targetContext)
        val resolver = PasukLandingTargetResolver(rowsColumn, column, PasukRowAnchorGeometry(rowsColumn, column))

        measure(flow, NARROW_WIDTH_PX)

        var exercisedFractionalLine = false
        for (fraction in anchors) {
            val target = flow.scrollTargetPasuk(PASUK_NUM, fraction)
            assertNotNull("no rewrapped tikkun target for fraction $fraction", target)
            val measuredTarget = checkNotNull(target)
            exercisedFractionalLine = exercisedFractionalLine || measuredTarget.topPx % 1f != 0f
            val resolved = checkNotNull(
                resolver.resolve(
                    flow = flow,
                    anchor = PasukViewportAnchor(PASUK_NUM, fraction),
                    topInsetPx = 0,
                    maxScrollPx = Int.MAX_VALUE,
                ),
            )
            val anchor = flow.anchorAt(resolved.scrollY.toFloat())
            assertEquals(PASUK_NUM, anchor?.pasukNum)
            assertEquals(0, anchor?.copyIndex)
            assertEquals(fraction, anchor?.intraPasukFractionMilli)
        }
        assertTrue("the fixture must exercise a fractional line boundary", exercisedFractionalLine)
    }

    /** Measured positions round-trip exactly when several canonical words share one rendered line. */
    @Test
    fun measuredPositionsRestoreAcrossRewrapWithMultipleWordsPerLine() = onMain {
        val flow = TikkunFlowView(instrumentation.targetContext)
        flow.render(fixtureWords(word = SHORT_FIXTURE_WORD), marksHidden = false, fontFactor = 1.0)
        measure(flow, WIDE_WIDTH_PX)
        val firstTarget = checkNotNull(
            flow.scrollTargetPasuk(PASUK_NUM, PasukAnchorProgression.measuredFractionMilli(0, WORD_COUNT)),
        )
        val measuredAnchors = (0..2).map { lineOffset ->
            checkNotNull(
                flow.anchorAt(
                    firstTarget.topPx + lineOffset * firstTarget.heightPx + firstTarget.heightPx * LINE_EDGE_FRACTION,
                ),
            )
        }
        assertTrue(
            "the short-word fixture must measure beyond its first canonical segment",
            measuredAnchors.any { it.intraPasukFractionMilli != measuredAnchors.first().intraPasukFractionMilli },
        )

        // A vertical reading edge cannot distinguish canonical words that share one
        // rendered line, so exact rewrap evidence uses a width narrow enough to give
        // every measured canonical segment its own line. The wide fixture still
        // measures positions beyond the first segment while several words share lines.
        measure(flow, SINGLE_WORD_WIDTH_PX)

        for (measured in measuredAnchors) {
            val target = checkNotNull(
                flow.scrollTargetPasuk(PASUK_NUM, measured.intraPasukFractionMilli, measured.copyIndex),
            )
            val restored = checkNotNull(flow.anchorAt(target.topPx + target.heightPx * LINE_EDGE_FRACTION))
            assertEquals(measured.pasukNum, restored.pasukNum)
            assertEquals(measured.copyIndex, restored.copyIndex)
            assertEquals(measured.intraPasukFractionMilli, restored.intraPasukFractionMilli)
        }
    }

    /** A whole-pasuk target begins at its inline marker rather than below it after a wrap. */
    @Test
    fun wholePasukLandingIncludesMarkerLine() = onMain {
        val flow = TikkunFlowView(instrumentation.targetContext)
        flow.render(fixtureWords(), marksHidden = false, fontFactor = 1.0)
        measure(flow, MARKER_WRAP_WIDTH_PX)
        val wholeTarget = checkNotNull(flow.scrollTargetPasuk(PASUK_NUM, fractionMilli = null))
        val firstFraction = PasukAnchorProgression.measuredFractionMilli(0, WORD_COUNT)
        val firstWordTarget = checkNotNull(flow.scrollTargetPasuk(PASUK_NUM, firstFraction))

        assertTrue(
            "whole-pasuk top ${wholeTarget.topPx} must precede first-word top ${firstWordTarget.topPx}",
            wholeTarget.topPx < firstWordTarget.topPx,
        )
    }

    /** Intentional trailing whitespace keeps the end of the last realized pasuk as its anchor. */
    @Test
    fun trailingWhitespaceAnchorsAtTheFinalScriptureSegment() = onMain {
        val flow = TikkunFlowView(instrumentation.targetContext)
        flow.render(fixtureWords(), marksHidden = false, fontFactor = 1.0)
        measure(flow, NARROW_WIDTH_PX)
        val bottomFraction = PasukAnchorProgression.measuredFractionMilli(WORD_COUNT - 1, WORD_COUNT)
        val bottomTarget = checkNotNull(flow.scrollTargetPasuk(PASUK_NUM, bottomFraction))

        val anchor = flow.anchorAt(bottomTarget.topPx + bottomTarget.heightPx + flow.readingEndPx())

        assertEquals(PASUK_NUM, anchor?.pasukNum)
        assertEquals(bottomFraction, anchor?.intraPasukFractionMilli)
    }

    /** Qri/annotation furniture is drawable text but never owns the canonical reading edge. */
    @Test
    fun nonCanonicalFurnitureDoesNotSwallowTheReadingAnchor() = onMain {
        val flow = TikkunFlowView(instrumentation.targetContext)
        flow.render(
            listOf(
                TikkunWord("א", color = null, fontSizeScale = MARKER_FONT_SCALE, bold = true),
                TikkunWord(FIXTURE_WORD, color = null, fontSizeScale = 1f, bold = false, pasukNum = PASUK_NUM),
                TikkunWord(
                    SHORT_FIXTURE_WORD,
                    TikkunWordStyle(
                        null,
                        1f,
                        PASUK_NUM,
                        canonicalSegmentIndex = 1,
                    ),
                    bold = false,
                ),
            ),
            marksHidden = false,
            fontFactor = 1.0,
        )
        measure(flow, NARROW_WIDTH_PX)

        val anchor = flow.anchorAt(0f)

        assertEquals(PASUK_NUM, anchor?.pasukNum)
        assertEquals(0, anchor?.intraPasukFractionMilli)
    }

    /** Both canonical segments of a maqaf-glued union target its one visual word; measurement names the first. */
    @Test
    fun maqafMergedSegmentsShareOneUnbreakableVisualAnchor() = onMain {
        val flow = TikkunFlowView(instrumentation.targetContext)
        flow.render(
            listOf(
                TikkunWord("א", color = null, fontSizeScale = MARKER_FONT_SCALE, bold = true),
                TikkunWord(
                    FIXTURE_WORD,
                    TikkunWordStyle(
                        null,
                        1f,
                        PASUK_NUM,
                        canonicalSegmentIndex = 1,
                    ),
                    bold = false,
                ),
                TikkunWord(
                    FIXTURE_WORD,
                    TikkunWordStyle(
                        null,
                        1f,
                        PASUK_NUM,
                        canonicalSegmentIndex = 2,
                        canonicalSegmentCount = 2,
                    ),
                    bold = false,
                ),
                TikkunWord(
                    SHORT_FIXTURE_WORD,
                    TikkunWordStyle(
                        null,
                        1f,
                        PASUK_NUM,
                        canonicalSegmentIndex = 4,
                    ),
                    bold = false,
                ),
            ),
            marksHidden = false,
            fontFactor = 1.0,
        )
        measure(flow, WIDE_WIDTH_PX)
        val canonicalUnitCount = 4
        val firstCoveredFraction = PasukAnchorProgression.measuredFractionMilli(1, canonicalUnitCount)
        val secondCoveredFraction = PasukAnchorProgression.measuredFractionMilli(2, canonicalUnitCount)
        val firstCoveredTarget = checkNotNull(flow.scrollTargetPasuk(PASUK_NUM, firstCoveredFraction))
        val secondCoveredTarget = checkNotNull(flow.scrollTargetPasuk(PASUK_NUM, secondCoveredFraction))
        assertEquals(firstCoveredTarget.topPx, secondCoveredTarget.topPx)

        measure(flow, NARROW_WIDTH_PX)

        val rewrappedFirst = checkNotNull(flow.scrollTargetPasuk(PASUK_NUM, firstCoveredFraction))
        val rewrappedSecond = checkNotNull(flow.scrollTargetPasuk(PASUK_NUM, secondCoveredFraction))
        assertEquals(rewrappedFirst.topPx, rewrappedSecond.topPx)
        val measured = checkNotNull(
            flow.anchorAt(rewrappedFirst.topPx + rewrappedFirst.heightPx * LINE_EDGE_FRACTION),
        )
        assertEquals(firstCoveredFraction, measured.intraPasukFractionMilli)
    }

    /** שניים מקרא copy identity restores into the measured rendered copy instead of concatenating fractions. */
    @Test
    fun shnayimCopyRestoresToSameTikkunCopy() = onMain {
        val flow = TikkunFlowView(instrumentation.targetContext)
        flow.render(fixtureWords(copyCount = 2), marksHidden = false, fontFactor = 1.0)
        measure(flow, NARROW_WIDTH_PX)
        val fraction = PasukAnchorProgression.measuredFractionMilli(WORD_COUNT / 2, WORD_COUNT)

        val secondCopyTarget = checkNotNull(flow.scrollTargetPasuk(PASUK_NUM, fraction, copyIndex = 1))
        val firstCopyTarget = checkNotNull(flow.scrollTargetPasuk(PASUK_NUM, fraction, copyIndex = 0))
        assertTrue(
            "the copied fixture must place its second rendering after the first",
            secondCopyTarget.topPx > firstCopyTarget.topPx,
        )
        val anchor = flow.anchorAt(secondCopyTarget.topPx + secondCopyTarget.heightPx * LINE_EDGE_FRACTION)

        assertEquals(PASUK_NUM, anchor?.pasukNum)
        assertEquals(1, anchor?.copyIndex)
        assertEquals(fraction, anchor?.intraPasukFractionMilli)
    }

    /** A stored second-copy position degrades to the only copy at the same canonical segment. */
    @Test
    fun shnayimOffFallsBackToSingleTikkunCopyAtSameCanonicalPosition() = onMain {
        val copied = TikkunFlowView(instrumentation.targetContext)
        copied.render(fixtureWords(copyCount = 2), marksHidden = false, fontFactor = 1.0)
        measure(copied, NARROW_WIDTH_PX)
        val fraction = PasukAnchorProgression.measuredFractionMilli(WORD_COUNT / 2, WORD_COUNT)
        val copiedTarget = checkNotNull(copied.scrollTargetPasuk(PASUK_NUM, fraction, copyIndex = 1))
        val copiedAnchor = copied.anchorAt(copiedTarget.topPx + copiedTarget.heightPx * LINE_EDGE_FRACTION)
        assertEquals(1, copiedAnchor?.copyIndex)

        val single = TikkunFlowView(instrumentation.targetContext)
        single.render(fixtureWords(copyCount = 1), marksHidden = false, fontFactor = 1.0)
        measure(single, WIDE_WIDTH_PX)
        val target = checkNotNull(
            single.scrollTargetPasuk(PASUK_NUM, copiedAnchor?.intraPasukFractionMilli, copiedAnchor?.copyIndex),
        )
        val restored = single.anchorAt(target.topPx + target.heightPx * LINE_EDGE_FRACTION)

        assertEquals(PASUK_NUM, restored?.pasukNum)
        assertEquals(0, restored?.copyIndex)
        assertEquals(copiedAnchor?.intraPasukFractionMilli, restored?.intraPasukFractionMilli)
    }


    private fun fixtureWords(copyCount: Int = 1, word: String = FIXTURE_WORD): List<TikkunWord> = listOf(
        TikkunWord("א", color = null, fontSizeScale = MARKER_FONT_SCALE, bold = true),
    ) + (0 until copyCount).flatMap { copyIndex ->
        (1..WORD_COUNT).map { canonicalIndex ->
            TikkunWord(
                word,
                TikkunWordStyle(
                    null,
                    1f,
                    PASUK_NUM,
                    canonicalSegmentIndex = canonicalIndex,
                    copyIndex = copyIndex,
                ),
                bold = false,
            )
        }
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
        private const val SHORT_FIXTURE_WORD = "אבג"
        private const val WIDE_WIDTH_PX = 760
        private const val NARROW_WIDTH_PX = 260
        private const val MARKER_WRAP_WIDTH_PX = 160
        private const val SINGLE_WORD_WIDTH_PX = 80
        private const val MARKER_FONT_SCALE = 0.8f
        private const val LINE_EDGE_FRACTION = 0.1f
        private const val FRACTIONAL_LINE_FONT_FACTOR = 1.07
    }
}

private fun measure(flow: TikkunFlowView, widthPx: Int) {
    flow.measure(
        MeasureSpec.makeMeasureSpec(widthPx, MeasureSpec.EXACTLY),
        MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED),
    )
    flow.layout(0, 0, widthPx, flow.measuredHeight)
}
