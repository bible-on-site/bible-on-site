package com.tanah.daily929.dev.reader.ui

import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.TextView
import com.tanah.daily929.dev.reader.model.PasukAnchorProgression
import com.tanah.daily929.dev.reader.model.PasukViewportAnchor
import kotlin.math.ceil

/** One rendered copy of a pasuk row, including a שניים מקרא repetition. */
internal data class PasukRowOccurrence(
    val cell: View,
    val scripture: TextView,
)

/** One canonical spoken segment located inside one rendered copy of a pasuk. */
internal data class PasukOccurrenceUnit(
    val occurrence: PasukRowOccurrence,
    val unitIndex: Int,
    val unitStartChar: Int?,
)

/** A frame-measured landing target in content and scroll coordinates. */
internal data class PasukLandingTarget(
    val row: View?,
    val scrollY: Int,
    val contentTop: Float,
    val contentHeight: Float,
    val maxScrollClamped: Boolean,
)

/** Row-mode geometry for measuring and restoring canonical intra-pasuk reading positions. */
internal class PasukRowAnchorGeometry(
    private val rowsColumn: LinearLayout,
    private val column: LinearLayout,
) {
    private data class ScriptureCell(
        val cell: LinearLayout,
        val scripture: TextView,
    )


    /** Every rendered copy of [pasukNum] in visual order, including שניים מקרא repetitions. */
    fun occurrences(pasukNum: Int): List<PasukRowOccurrence> =
        (0 until rowsColumn.childCount).asSequence()
            .mapNotNull { rowsColumn.getChildAt(it) as? ViewGroup }
            .filter { it.tag as? Int == pasukNum }
            .mapNotNull { cell ->
                (cell.getChildAt(0) as? TextView)?.let { scripture -> PasukRowOccurrence(cell, scripture) }
            }
            .toList()

    /**
     * Resolves a canonical progression fraction back to its rendered row and segment.
     * Copy preference is exact when that שניים מקרא copy still exists and otherwise
     * degrades to the first rendering of the same canonical position.
     */
    fun occurrenceAt(pasukNum: Int, fractionMilli: Int?, copyIndex: Int? = null): PasukOccurrenceUnit? {
        val occurrences = occurrences(pasukNum)
        val occurrence = copyIndex
            ?.let { preferred -> occurrences.getOrNull(preferred) }
            ?: occurrences.firstOrNull()
        val ranges = occurrence?.let { PasukAnchorTextMetadata.ranges(it.scripture) }.orEmpty()
        val unitIndex = fractionMilli?.let { fraction ->
            if (ranges.isEmpty()) null else PasukAnchorProgression.locate(fraction, ranges.size)
        }
        return when {
            occurrence == null -> null
            fractionMilli == null -> PasukOccurrenceUnit(occurrence, unitIndex = 0, unitStartChar = 0)
            unitIndex == null -> null
            else -> PasukOccurrenceUnit(occurrence, unitIndex, ranges[unitIndex].start)
        }
    }


    /**
     * Measures the scripture line at the unobstructed reading edge. When inline
     * commentary fills the viewport between two pesukim, the hosting cell remains
     * the reading position instead of skipping ahead to offscreen scripture.
     */
    fun measureAnchor(scrollY: Int, readingTopPx: Int, readingBottomPx: Int): PasukViewportAnchor? {
        val rowsTop = rowsColumn.top + column.top - scrollY
        val readingBottom = readingBottomPx.coerceAtLeast(readingTopPx)
        val cells = scriptureCells()
        val intersectingScripture = cells.firstOrNull { cell ->
            val scriptureTop = rowsTop + cell.cell.top + cell.scripture.top
            val scriptureBottom = rowsTop + cell.cell.top + cell.scripture.bottom
            scriptureBottom > readingTopPx && scriptureTop < readingBottom
        }
        val anchorCell = intersectingScripture ?: cells.firstOrNull { cell ->
            val cellTop = rowsTop + cell.cell.top
            val cellBottom = rowsTop + cell.cell.bottom
            cellBottom > readingTopPx && cellTop < readingBottom
        } ?: cells.firstOrNull { cell ->
            rowsTop + cell.cell.bottom > readingTopPx
        } ?: cells.lastOrNull()
        return anchorCell?.let { cell ->
            val pasukNum = cell.cell.tag as Int
            val occurrences = occurrences(pasukNum)
            val copyIndex = occurrences.indexOfFirst { it.scripture === cell.scripture }.takeIf { it >= 0 }
            val fraction = measureFraction(
                scripture = cell.scripture,
                scriptureTop = rowsTop + cell.cell.top + cell.scripture.top,
                readingTopPx = readingTopPx,
            ) ?: return null
            PasukViewportAnchor(
                pasukNum,
                fraction,
                copyIndex = copyIndex,
            )
        }
    }

    /** The cell-relative vertical offset of the line containing the located canonical segment. */
    fun lineOffset(target: PasukOccurrenceUnit, fractionMilli: Int?): Int {
        val scripture = target.occurrence.scripture
        val layout = scripture.layout
        val textLength = scripture.text.length
        return when {
            fractionMilli == null -> 0
            layout == null || textLength == 0 || target.unitStartChar == null -> scripture.top
            else -> {
                val charIndex = target.unitStartChar.coerceIn(0, textLength - 1)
                val line = layout.getLineForOffset(charIndex)
                scripture.top + scripture.totalPaddingTop + layout.getLineTop(line)
            }
        }
    }

    /** Measures canonical spoken segments inside the rendered copy owning the reading edge. */
    private fun measureFraction(
        scripture: TextView,
        scriptureTop: Int,
        readingTopPx: Int,
    ): Int? {
        val ranges = PasukAnchorTextMetadata.ranges(scripture)
        val layout = scripture.layout
        val measurableText = ranges.isNotEmpty() && (layout?.height ?: 0) > 0
        if (!measurableText || layout == null) {
            return null
        }
        val layoutY = (readingTopPx - scriptureTop - scripture.totalPaddingTop)
            .coerceIn(0, layout.height - 1)
        val line = layout.getLineForVertical(layoutY)
        val lineStart = layout.getLineStart(line).coerceIn(0, scripture.text.length)
        val unitIndex = ranges.indexOfFirst { range -> range.end > lineStart }
            .takeIf { it >= 0 }
            ?: ranges.lastIndex
        return PasukAnchorProgression.measuredFractionMilli(unitIndex, ranges.size)
    }

    private fun scriptureCells(): List<ScriptureCell> =
        (0 until rowsColumn.childCount).asSequence()
            .mapNotNull { rowsColumn.getChildAt(it) as? LinearLayout }
            .filter { cell -> cell.tag is Int }
            .mapNotNull { cell ->
                (cell.getChildAt(0) as? TextView)?.let { scripture -> ScriptureCell(cell, scripture) }
            }
            .toList()
}

/** Resolves frame-local landing targets for row mode and the continuous tikkun flow. */
internal class PasukLandingTargetResolver(
    private val rowsColumn: LinearLayout,
    private val column: LinearLayout,
    private val rowGeometry: PasukRowAnchorGeometry,
) {
    /** Resolves the current target after every asynchronous layout correction. */
    fun resolve(
        flow: TikkunFlowView?,
        anchor: PasukViewportAnchor,
        topInsetPx: Int,
        maxScrollPx: Int,
    ): PasukLandingTarget? = if (flow != null) {
        tikkunTarget(flow, anchor, topInsetPx, maxScrollPx)
    } else {
        rowTarget(anchor, topInsetPx, maxScrollPx)
    }

    /** Whether a not-yet-measured flow owns the target pasuk and may produce a later target. */
    fun tikkunTargetCanAppear(flow: TikkunFlowView?, pasukNum: Int): Boolean =
        flow?.anchorGeometry?.containsPasuk(pasukNum) == true

    private fun rowTarget(
        anchor: PasukViewportAnchor,
        topInsetPx: Int,
        maxScrollPx: Int,
    ): PasukLandingTarget? = rowGeometry.occurrenceAt(
        anchor.pasukNum,
        anchor.intraPasukFractionMilli,
        anchor.copyIndex,
    )?.let { occurrenceUnit ->
        val occurrence = occurrenceUnit.occurrence
        val rowTop = occurrence.cell.top + rowsColumn.top + column.top
        val targetOffset = rowGeometry.lineOffset(occurrenceUnit, anchor.intraPasukFractionMilli)
        val desiredScrollY = rowTop + targetOffset - topInsetPx.coerceAtLeast(0)
        PasukLandingTarget(
            row = occurrence.cell,
            scrollY = PasukAnchorProgression.clampedScrollTarget(
                contentTopPx = rowTop,
                targetOffsetPx = targetOffset,
                topInsetPx = topInsetPx,
                maxScrollPx = maxScrollPx,
            ),
            contentTop = (rowTop + targetOffset).toFloat(),
            contentHeight = occurrence.scripture.height.toFloat(),
            maxScrollClamped = desiredScrollY > maxScrollPx.coerceAtLeast(0),
        )
    }

    private fun tikkunTarget(
        flow: TikkunFlowView,
        anchor: PasukViewportAnchor,
        topInsetPx: Int,
        maxScrollPx: Int,
    ): PasukLandingTarget? = flow.scrollTargetPasuk(
        anchor.pasukNum,
        anchor.intraPasukFractionMilli,
        anchor.copyIndex,
    )?.let { target ->
        val flowTop = flow.top + column.top
        val targetOffset = ceil(target.topPx).toInt()
        val desiredScrollY = flowTop + targetOffset - topInsetPx.coerceAtLeast(0)
        PasukLandingTarget(
            row = null,
            scrollY = PasukAnchorProgression.clampedScrollTarget(
                contentTopPx = flowTop,
                targetOffsetPx = targetOffset,
                topInsetPx = topInsetPx,
                maxScrollPx = maxScrollPx,
            ),
            contentTop = flowTop + target.topPx,
            contentHeight = target.heightPx,
            maxScrollClamped = desiredScrollY > maxScrollPx.coerceAtLeast(0),
        )
    }
}
