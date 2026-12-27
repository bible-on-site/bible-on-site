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
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Device-layout coverage for row-mode intra-pasuk measurement and rewrap restoration. */
@RunWith(AndroidJUnit4::class)
class PasukRowAnchorGeometryInstrumentationTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()

    /** Top, middle, and bottom lines of a long pasuk remain within one narrow line after rewrap. */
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
            anchor
        }

        harness.layout(NARROW_WIDTH_PX)

        for (anchor in measuredAnchors) {
            val target = checkNotNull(harness.geometry.occurrenceAt(PASUK_NUM, anchor.intraPasukFractionMilli))
            val targetScrollY = harness.scrollForTarget(target, anchor.intraPasukFractionMilli)
            val restored = checkNotNull(harness.geometry.measureAnchor(targetScrollY, readingTopPx = 0))
            assertEquals(PASUK_NUM, restored.pasukNum)
            assertEquals(
                "rewrap drifted from ${anchor.intraPasukFractionMilli}",
                anchor.intraPasukFractionMilli,
                restored.intraPasukFractionMilli,
            )
        }
    }

    /** Concatenated שניים מקרא progression restores into the copy that was actually being read. */
    @Test
    fun shnayimCopyRestoresToSameRenderedCopy() = onMain {
        val harness = RowHarness(instrumentation.targetContext, copyCount = 2)
        harness.layout(WIDE_WIDTH_PX)
        val lineCount = harness.copyText(1).layout.lineCount
        val anchor = harness.measureAtLine(copyIndex = 1, line = lineCount / 2)
        val copyStartFraction = PasukAnchorProgression.measuredFractionMilli(1, 0, harness.unitCounts())
        assertTrue(
            "the second-copy fixture must measure after its concatenated boundary",
            (anchor.intraPasukFractionMilli ?: 0) > copyStartFraction,
        )

        harness.layout(NARROW_WIDTH_PX)

        val target = checkNotNull(harness.geometry.occurrenceAt(PASUK_NUM, anchor.intraPasukFractionMilli))
        assertSame(harness.copyText(1), target.occurrence.scripture)
        val targetScrollY = harness.scrollForTarget(target, anchor.intraPasukFractionMilli)
        val restored = checkNotNull(harness.geometry.measureAnchor(targetScrollY, readingTopPx = 0))
        assertEquals(PASUK_NUM, restored.pasukNum)
        assertTrue(
            "restoration crossed back into the first rendered copy",
            (restored.intraPasukFractionMilli ?: 0) >= copyStartFraction,
        )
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
    ) {
        private val column = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
        private val rowsColumn = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
        val geometry = PasukRowAnchorGeometry(rowsColumn, column)
        private val copies = mutableListOf<PasukRowOccurrence>()

        init {
            column.addView(rowsColumn, LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
            repeat(copyCount) { copyIndex ->
                val cell = LinearLayout(context).apply {
                    orientation = LinearLayout.VERTICAL
                    layoutDirection = View.LAYOUT_DIRECTION_RTL
                    tag = PASUK_NUM
                }
                val text = TextView(context).apply {
                    layoutDirection = View.LAYOUT_DIRECTION_RTL
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, FIXTURE_TEXT_SIZE_SP)
                    setPadding(FIXTURE_PADDING_PX, FIXTURE_PADDING_PX, FIXTURE_PADDING_PX, FIXTURE_PADDING_PX)
                    this.text = longPasukText(copyIndex)
                }
                cell.addView(text, LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
                rowsColumn.addView(
                    cell,
                    LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT),
                )
                copies += PasukRowOccurrence(cell, text)
            }
        }

        fun layout(widthPx: Int) {
            val widthSpec = MeasureSpec.makeMeasureSpec(widthPx, MeasureSpec.EXACTLY)
            val heightSpec = MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED)
            column.measure(widthSpec, heightSpec)
            column.layout(0, 0, widthPx, column.measuredHeight)
        }

        fun copyText(copyIndex: Int): TextView = copies[copyIndex].scripture

        fun unitCounts(): List<Int> = copies.map { it.scripture.text.length }

        fun measureAtLine(copyIndex: Int, line: Int): PasukViewportAnchor {
            val scrollY = scrollForLine(copyIndex, line)
            return checkNotNull(geometry.measureAnchor(scrollY, readingTopPx = 0))
        }

        fun expectedFraction(copyIndex: Int, line: Int): Int {
            val layout = copyText(copyIndex).layout
            return PasukAnchorProgression.measuredFractionMilli(copyIndex, layout.getLineStart(line), unitCounts())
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

        private fun longPasukText(copyIndex: Int): String {
            val copyMarker = if (copyIndex == 0) "" else "שנית "
            return copyMarker + (1..FIXTURE_WORD_COUNT).joinToString(" ") { "אבגדהוזחטי" }
        }
    }

    private companion object {
        private const val PASUK_NUM = 1
        private const val WIDE_WIDTH_PX = 760
        private const val NARROW_WIDTH_PX = 360
        private const val FIXTURE_TEXT_SIZE_SP = 20f
        private const val FIXTURE_PADDING_PX = 12
        private const val FIXTURE_WORD_COUNT = 80
        private const val MINIMUM_WRAPPED_LINES = 4
    }
}
