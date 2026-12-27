package com.tanah.daily929.dev.reader.ui

import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.TextView
import com.tanah.daily929.dev.reader.model.PasukAnchorProgression
import com.tanah.daily929.dev.reader.model.PasukViewportAnchor
import kotlin.math.abs
import kotlin.math.roundToInt

/** One rendered copy of a pasuk row, including a שניים מקרא repetition. */
internal data class PasukRowOccurrence(
    val cell: View,
    val scripture: TextView,
)

/** One canonical character located inside one rendered copy of a pasuk. */
internal data class PasukOccurrenceUnit(
    val occurrence: PasukRowOccurrence,
    val unitIndex: Int,
)

/** A frame-measured landing target in content and scroll coordinates. */
internal data class PasukLandingTarget(
    val row: View?,
    val scrollY: Int,
    val contentTop: Float,
    val contentHeight: Float,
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

    private data class LineStartCandidate(
        val unit: PasukOccurrenceUnit,
        val fractionMilli: Int,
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

    /** Resolves a concatenated-copy progression fraction back to its rendered row and character. */
    fun occurrenceAt(pasukNum: Int, fractionMilli: Int?): PasukOccurrenceUnit? {
        val occurrences = occurrences(pasukNum)
        return when {
            occurrences.isEmpty() -> null
            fractionMilli == null -> PasukOccurrenceUnit(occurrences.first(), 0)
            else -> lineStartOccurrenceAt(occurrences, fractionMilli)
                ?: progressionOccurrenceAt(occurrences, fractionMilli)
        }
    }

    /**
     * Measurement records line starts, not arbitrary characters. Long doubled pesukim can
     * contain more canonical characters than the fraction scale, so restoring the nearest
     * arbitrary character can slip one character across a line boundary. Choose the nearest
     * realized line-start candidate instead; those starts are sparse enough to remain stable.
     */
    private fun lineStartOccurrenceAt(
        occurrences: List<PasukRowOccurrence>,
        fractionMilli: Int,
    ): PasukOccurrenceUnit? {
        val unitCounts = occurrences.map { it.scripture.text.length }
        return occurrences.flatMapIndexed { occurrenceIndex, occurrence ->
            lineStartCandidates(occurrenceIndex, occurrence, unitCounts)
        }.minByOrNull { candidate -> abs(candidate.fractionMilli - fractionMilli) }?.unit
    }

    private fun lineStartCandidates(
        occurrenceIndex: Int,
        occurrence: PasukRowOccurrence,
        unitCounts: List<Int>,
    ): List<LineStartCandidate> {
        val scripture = occurrence.scripture
        val layout = scripture.layout
        val textLength = scripture.text.length
        return if (layout == null || textLength == 0) {
            emptyList()
        } else {
            (0 until layout.lineCount).map { line ->
                val unitIndex = layout.getLineStart(line).coerceIn(0, textLength - 1)
                LineStartCandidate(
                    unit = PasukOccurrenceUnit(occurrence, unitIndex),
                    fractionMilli = PasukAnchorProgression.measuredFractionMilli(
                        occurrenceIndex = occurrenceIndex,
                        unitIndex = unitIndex,
                        occurrenceUnitCounts = unitCounts,
                    ),
                )
            }
        }
    }

    /** Generic proportion fallback while an asynchronous first frame has no TextLayout yet. */
    private fun progressionOccurrenceAt(
        occurrences: List<PasukRowOccurrence>,
        fractionMilli: Int,
    ): PasukOccurrenceUnit? {
        val location = PasukAnchorProgression.locate(
            fractionMilli,
            occurrences.map { occurrence -> occurrence.scripture.text.length },
        ) ?: return null
        val occurrence = occurrences.getOrNull(location.occurrenceIndex) ?: occurrences.first()
        val lastUnit = (occurrence.scripture.text.length - 1).coerceAtLeast(0)
        return PasukOccurrenceUnit(occurrence, location.unitIndex.coerceIn(0, lastUnit))
    }

    /** Measures the first scripture line at the unobstructed reading edge. */
    fun measureAnchor(scrollY: Int, readingTopPx: Int): PasukViewportAnchor? {
        val rowsTop = rowsColumn.top + column.top - scrollY
        val cells = scriptureCells()
        val anchorCell = cells.firstOrNull { cell ->
            rowsTop + cell.cell.top + cell.scripture.bottom > readingTopPx
        } ?: cells.lastOrNull()
        return anchorCell?.let { cell ->
            val pasukNum = cell.cell.tag as Int
            PasukViewportAnchor(
                pasukNum,
                measureFraction(
                    pasukNum = pasukNum,
                    scripture = cell.scripture,
                    scriptureTop = rowsTop + cell.cell.top + cell.scripture.top,
                    readingTopPx = readingTopPx,
                ),
            )
        }
    }

    /** The cell-relative vertical offset of the line containing the located canonical character. */
    fun lineOffset(target: PasukOccurrenceUnit, fractionMilli: Int?): Int {
        val scripture = target.occurrence.scripture
        val layout = scripture.layout
        val textLength = scripture.text.length
        return when {
            fractionMilli == null -> 0
            layout == null || textLength == 0 -> scripture.top
            else -> {
                val charIndex = target.unitIndex.coerceIn(0, textLength - 1)
                val line = layout.getLineForOffset(charIndex)
                scripture.top + scripture.totalPaddingTop + layout.getLineTop(line)
            }
        }
    }

    /** Measures canonical characters through every rendered copy of the anchor pasuk. */
    private fun measureFraction(
        pasukNum: Int,
        scripture: TextView,
        scriptureTop: Int,
        readingTopPx: Int,
    ): Int {
        val occurrences = occurrences(pasukNum)
        val occurrenceIndex = occurrences.indexOfFirst { it.scripture === scripture }
        val layout = scripture.layout
        val textLength = scripture.text.length
        val unitCounts = occurrences.map { it.scripture.text.length }
        val measurableText = occurrenceIndex >= 0 && textLength > 0 && (layout?.height ?: 0) > 0
        return if (measurableText && unitCounts.sum() > 0 && layout != null) {
            val layoutY = (readingTopPx - scriptureTop - scripture.totalPaddingTop)
                .coerceIn(0, layout.height - 1)
            val line = layout.getLineForVertical(layoutY)
            val lineStart = layout.getLineStart(line).coerceIn(0, textLength - 1)
            PasukAnchorProgression.measuredFractionMilli(
                occurrenceIndex = occurrenceIndex,
                unitIndex = lineStart,
                occurrenceUnitCounts = unitCounts,
            )
        } else {
            0
        }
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
        pasukNum: Int,
        fractionMilli: Int?,
        topInsetPx: Int,
        maxScrollPx: Int,
    ): PasukLandingTarget? = if (flow != null) {
        tikkunTarget(flow, pasukNum, fractionMilli, topInsetPx, maxScrollPx)
    } else {
        rowTarget(pasukNum, fractionMilli, topInsetPx, maxScrollPx)
    }

    /** Whether a not-yet-measured flow owns the target pasuk and may produce a later target. */
    fun tikkunTargetCanAppear(flow: TikkunFlowView?, pasukNum: Int): Boolean =
        flow?.anchorGeometry?.containsPasuk(pasukNum) == true

    private fun rowTarget(
        pasukNum: Int,
        fractionMilli: Int?,
        topInsetPx: Int,
        maxScrollPx: Int,
    ): PasukLandingTarget? = rowGeometry.occurrenceAt(pasukNum, fractionMilli)?.let { occurrenceUnit ->
        val occurrence = occurrenceUnit.occurrence
        val rowTop = occurrence.cell.top + rowsColumn.top + column.top
        val targetOffset = rowGeometry.lineOffset(occurrenceUnit, fractionMilli)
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
        )
    }

    private fun tikkunTarget(
        flow: TikkunFlowView,
        pasukNum: Int,
        fractionMilli: Int?,
        topInsetPx: Int,
        maxScrollPx: Int,
    ): PasukLandingTarget? = flow.scrollTargetPasuk(pasukNum, fractionMilli)?.let { target ->
        val flowTop = flow.top + column.top
        val targetOffset = target.topPx.roundToInt()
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
        )
    }
}
