package com.tanah.daily929.dev.reader.ui

import android.content.Context
import android.util.TypedValue
import android.view.View
import android.view.View.MeasureSpec
import android.view.ViewGroup.LayoutParams
import android.widget.LinearLayout
import android.widget.TextView
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.tanah.daily929.dev.reader.model.PasukAnchorProgression
import com.tanah.daily929.dev.reader.model.PasukViewportAnchor
import com.tanah.daily929.dev.reader.text.PasukCanonicalSegmentRange
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Device-layout coverage for row-mode canonical intra-pasuk measurement and rewrap restoration. */
@RunWith(AndroidJUnit4::class)
class PasukRowAnchorGeometryInstrumentationTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()

    /** Top, middle, and bottom canonical segments remain within quantization after rewrap. */
    @Test
    fun measuredLinesRestoreAcrossRewrap() = onMain {
        val harness = RowHarness(instrumentation.targetContext, copyCount = 2)
        harness.layout(WIDE_WIDTH_PX)
        val lineCount = harness.copyText(0).layout.lineCount
        assertTrue("the fixture must wrap into multiple lines", lineCount >= MINIMUM_WRAPPED_LINES)
        val measuredAnchors = listOf(0, lineCount / 2, lineCount - 1).map { line ->
            val anchor = harness.measureAtLine(copyIndex = 0, line = line)
            val expected = harness.expectedFraction(copyIndex = 0, line = line)
            assertEquals("measured fraction at line $line", expected, anchor.intraPasukFractionMilli)
            assertEquals(0, anchor.copyIndex)
            anchor
        }

        harness.layout(NARROW_WIDTH_PX)

        for (anchor in measuredAnchors) {
            val target = checkNotNull(
                harness.geometry.occurrenceAt(PASUK_NUM, anchor.intraPasukFractionMilli, anchor.copyIndex),
            )
            val targetScrollY = harness.scrollForTarget(target, anchor.intraPasukFractionMilli)
            val restored = checkNotNull(harness.measureAtScroll(targetScrollY))
            assertEquals(PASUK_NUM, restored.pasukNum)
            assertEquals(anchor.copyIndex, restored.copyIndex)
            assertEquals(
                "rewrap drifted from ${anchor.intraPasukFractionMilli}",
                anchor.intraPasukFractionMilli,
                restored.intraPasukFractionMilli,
            )
        }
    }

    /** שניים מקרא copy identity is explicit and restores into the copy that was actually being read. */
    @Test
    fun shnayimCopyRestoresToSameRenderedCopy() = onMain {
        val harness = RowHarness(instrumentation.targetContext, copyCount = 2)
        harness.layout(WIDE_WIDTH_PX)
        val lineCount = harness.copyText(1).layout.lineCount
        val anchor = harness.measureAtLine(copyIndex = 1, line = lineCount / 2)
        assertEquals(1, anchor.copyIndex)

        harness.layout(NARROW_WIDTH_PX)

        val target = checkNotNull(
            harness.geometry.occurrenceAt(PASUK_NUM, anchor.intraPasukFractionMilli, anchor.copyIndex),
        )
        assertSame(harness.copyText(1), target.occurrence.scripture)
        val targetScrollY = harness.scrollForTarget(target, anchor.intraPasukFractionMilli)
        val restored = checkNotNull(harness.measureAtScroll(targetScrollY))
        assertEquals(PASUK_NUM, restored.pasukNum)
        assertEquals(1, restored.copyIndex)
        assertEquals(anchor.intraPasukFractionMilli, restored.intraPasukFractionMilli)
    }

    /** Removing שניים מקרא keeps the canonical position instead of reinterpreting the copied fraction. */
    @Test
    fun shnayimOffFallsBackToSingleCopyAtSameCanonicalPosition() = onMain {
        val copied = RowHarness(instrumentation.targetContext, copyCount = 2)
        copied.layout(WIDE_WIDTH_PX)
        val anchor = copied.measureAtLine(copyIndex = 1, line = copied.copyText(1).layout.lineCount / 2)
        assertEquals(1, anchor.copyIndex)

        val single = RowHarness(instrumentation.targetContext, copyCount = 1)
        single.layout(NARROW_WIDTH_PX)
        val target = checkNotNull(
            single.geometry.occurrenceAt(PASUK_NUM, anchor.intraPasukFractionMilli, anchor.copyIndex),
        )
        assertSame(single.copyText(0), target.occurrence.scripture)
        val targetScrollY = single.scrollForTarget(target, anchor.intraPasukFractionMilli)
        val restored = checkNotNull(single.measureAtScroll(targetScrollY))

        assertEquals(PASUK_NUM, restored.pasukNum)
        assertEquals(0, restored.copyIndex)
        assertEquals(anchor.intraPasukFractionMilli, restored.intraPasukFractionMilli)
    }

    /** Inline commentary taller than the viewport keeps its host instead of skipping to the next pasuk. */
    @Test
    fun inlineCommentaryViewportKeepsHostingPasuk() = onMain {
        val harness = RowHarness(
            instrumentation.targetContext,
            copyCount = 1,
            commentaryHeightPx = TALL_COMMENTARY_HEIGHT_PX,
            appendFollowingPasuk = true,
        )
        harness.layout(WIDE_WIDTH_PX)
        val hostCell = harness.copyText(0).parent as View
        val scriptureContentBottom = hostCell.top + harness.copyText(0).bottom
        val scrollY = scriptureContentBottom + COMMENTARY_SCROLL_OFFSET_PX

        val anchor = checkNotNull(
            harness.geometry.measureAnchor(
                scrollY,
                readingTopPx = 0,
                readingBottomPx = READING_VIEWPORT_HEIGHT_PX,
            ),
        )

        assertEquals(PASUK_NUM, anchor.pasukNum)
        assertEquals(0, anchor.copyIndex)
    }

    /** Illustrated content before the first pasuk keeps the first upcoming pasuk instead of the final row. */
    @Test
    fun illustrationViewportBeforeFirstRowKeepsFirstUpcomingPasuk() = onMain {
        val harness = RowHarness(
            instrumentation.targetContext,
            copyCount = 1,
            appendFollowingPasuk = true,
            leadingContentHeightPx = ILLUSTRATION_HEIGHT_PX,
        )
        harness.layout(WIDE_WIDTH_PX)

        val anchor = checkNotNull(
            harness.geometry.measureAnchor(
                ILLUSTRATION_SCROLL_OFFSET_PX,
                readingTopPx = 0,
                readingBottomPx = READING_VIEWPORT_HEIGHT_PX,
            ),
        )

        assertEquals(PASUK_NUM, anchor.pasukNum)
        assertEquals(0, anchor.copyIndex)
    }

    /** A row whose canonical metadata cannot be trusted publishes no anchor rather than resetting progression. */
    @Test
    fun missingCanonicalMetadataDoesNotFabricatePasukStart() = onMain {
        val harness = RowHarness(instrumentation.targetContext, copyCount = 1)
        PasukAnchorTextMetadata.attachRanges(harness.copyText(0), emptyList())
        harness.layout(WIDE_WIDTH_PX)

        assertNull(harness.measureAtScroll(scrollY = 0))
    }

    private fun <T> onMain(block: () -> T): T {
        var result: Result<T>? = null
        instrumentation.runOnMainSync {
            result = runCatching(block)
        }
        return checkNotNull(result).getOrThrow()
    }

    private class RowHarness(
        context: Context,
        copyCount: Int,
        commentaryHeightPx: Int = 0,
        appendFollowingPasuk: Boolean = false,
        leadingContentHeightPx: Int = 0,
    ) {
        private val column = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
        private val rowsColumn = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
        val geometry = PasukRowAnchorGeometry(rowsColumn, column)
        private val copies = mutableListOf<PasukRowOccurrence>()

        init {
            if (leadingContentHeightPx > 0) {
                column.addView(
                    View(context),
                    LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, leadingContentHeightPx),
                )
            }
            column.addView(rowsColumn, LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
            repeat(copyCount) {
                val cell = LinearLayout(context).apply {
                    orientation = LinearLayout.VERTICAL
                    layoutDirection = View.LAYOUT_DIRECTION_RTL
                    tag = PASUK_NUM
                }
                val text = TextView(context).apply {
                    layoutDirection = View.LAYOUT_DIRECTION_RTL
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, FIXTURE_TEXT_SIZE_SP)
                    setPadding(FIXTURE_PADDING_PX, FIXTURE_PADDING_PX, FIXTURE_PADDING_PX, FIXTURE_PADDING_PX)
                    this.text = longPasukText()
                    PasukAnchorTextMetadata.attachRanges(this, canonicalRanges(this.text.toString()))
                }
                cell.addView(text, LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
                rowsColumn.addView(
                    cell,
                    LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT),
                )
                copies += PasukRowOccurrence(cell, text)
            }
            if (commentaryHeightPx > 0) {
                (copies.first().cell as LinearLayout).addView(
                    View(context),
                    LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, commentaryHeightPx),
                )
            }
            if (appendFollowingPasuk) {
                val cell = LinearLayout(context).apply {
                    orientation = LinearLayout.VERTICAL
                    layoutDirection = View.LAYOUT_DIRECTION_RTL
                    tag = FOLLOWING_PASUK_NUM
                }
                cell.addView(
                    TextView(context).apply {
                        text = FOLLOWING_PASUK_TEXT
                        PasukAnchorTextMetadata.attachRanges(
                            this,
                            listOf(PasukCanonicalSegmentRange(1, 0, text.length)),
                        )
                    },
                    LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT),
                )
                rowsColumn.addView(
                    cell,
                    LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT),
                )
            }
        }

        fun layout(widthPx: Int) {
            val widthSpec = MeasureSpec.makeMeasureSpec(widthPx, MeasureSpec.EXACTLY)
            val heightSpec = MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED)
            column.measure(widthSpec, heightSpec)
            column.layout(0, 0, widthPx, column.measuredHeight)
        }

        fun copyText(copyIndex: Int): TextView = copies[copyIndex].scripture

        fun measureAtScroll(scrollY: Int): PasukViewportAnchor? = geometry.measureAnchor(
            scrollY,
            readingTopPx = 0,
            readingBottomPx = READING_VIEWPORT_HEIGHT_PX,
        )

        fun measureAtLine(copyIndex: Int, line: Int): PasukViewportAnchor {
            val scrollY = scrollForLine(copyIndex, line)
            return checkNotNull(measureAtScroll(scrollY))
        }

        fun expectedFraction(copyIndex: Int, line: Int): Int {
            val text = copyText(copyIndex)
            val ranges = PasukAnchorTextMetadata.ranges(text)
            val lineStart = text.layout.getLineStart(line)
            val unitIndex = ranges.indexOfFirst { it.end > lineStart }.takeIf { it >= 0 } ?: ranges.lastIndex
            return PasukAnchorProgression.measuredFractionMilli(unitIndex, ranges.size)
        }

        fun scrollForTarget(target: PasukOccurrenceUnit, fractionMilli: Int?): Int {
            val rowTop = target.occurrence.cell.top + rowsColumn.top + column.top
            return rowTop + geometry.lineOffset(target, fractionMilli)
        }

        private fun scrollForLine(copyIndex: Int, line: Int): Int {
            val occurrence = copies[copyIndex]
            val text = occurrence.scripture
            val rowTop = occurrence.cell.top + rowsColumn.top + column.top
            return rowTop + text.top + text.totalPaddingTop + text.layout.getLineTop(line)
        }

        private fun longPasukText(): String =
            (1..FIXTURE_WORD_COUNT).joinToString(" ") { FIXTURE_WORD }

        private fun canonicalRanges(text: String): List<PasukCanonicalSegmentRange> {
            var cursor = 0
            return (1..FIXTURE_WORD_COUNT).map { canonicalIndex ->
                val start = text.indexOf(FIXTURE_WORD, cursor)
                val end = start + FIXTURE_WORD.length
                cursor = end
                PasukCanonicalSegmentRange(canonicalIndex, start, end)
            }
        }
    }

    private companion object {
        private const val PASUK_NUM = 1
        private const val FOLLOWING_PASUK_NUM = 2
        private const val WIDE_WIDTH_PX = 760
        private const val NARROW_WIDTH_PX = 360
        private const val FIXTURE_TEXT_SIZE_SP = 20f
        private const val FIXTURE_PADDING_PX = 12
        private const val FIXTURE_WORD_COUNT = 40
        private const val FIXTURE_WORD = "אבגדהוזחטי"
        private const val FOLLOWING_PASUK_TEXT = "פסוק הבא"
        private const val MINIMUM_WRAPPED_LINES = 4
        private const val READING_VIEWPORT_HEIGHT_PX = 400
        private const val TALL_COMMENTARY_HEIGHT_PX = 1000
        private const val COMMENTARY_SCROLL_OFFSET_PX = 200
        private const val ILLUSTRATION_HEIGHT_PX = 900
        private const val ILLUSTRATION_SCROLL_OFFSET_PX = 150
    }
}
