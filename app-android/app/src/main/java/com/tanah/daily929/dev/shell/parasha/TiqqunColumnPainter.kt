package com.tanah.daily929.dev.shell.parasha

import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Typeface
import com.tanah.daily929.dev.parasha.ScrollColumn
import com.tanah.daily929.dev.parasha.ScrollWord
import com.tanah.daily929.dev.parasha.SpecialLetterForm
import com.tanah.daily929.dev.reader.text.PasukDisplayInputs

/** The two texts of a tiqqun. */
internal enum class TiqqunSide {
    WRITTEN,
    POINTED,
}

private class LetterRun(val text: String, val scale: Float = 1f, val broken: Boolean = false, val width: Float = 0f)

private class PaintedWord(val runs: List<LetterRun>, val size: TiqqunWordSize, val inUnit: Boolean)

private data class PreparedColumnKey(
    val column: ScrollColumn,
    val side: TiqqunSide,
    val width: Float,
    val letterSize: Float,
)

private data class MeasuredRunKey(val text: String, val size: Float)

private class PreparedColumn(val rows: List<PreparedRow>)

private class PreparedRow(val words: List<PreparedWord>, val style: PreparedRowStyle)

private class PreparedRowStyle(val size: Float, val widthScale: Float, val stretch: Float)

private class PreparedWord(val runs: List<LetterRun>, val offset: Float, val inUnit: Boolean)

/** Draws scroll columns row by row; rows are never wrapped to the screen. */
internal class TiqqunColumnPainter(private val inputs: PasukDisplayInputs, face: Typeface) {
    private val ink = Paint(Paint.ANTI_ALIAS_FLAG).apply { typeface = face }
    private val line = Paint()
    private val preparedColumns =
        object : LinkedHashMap<PreparedColumnKey, PreparedColumn>(MAX_PREPARED_COLUMNS * 2, LINKED_HASH_LOAD, true) {
            override fun removeEldestEntry(
                eldest: MutableMap.MutableEntry<PreparedColumnKey, PreparedColumn>?,
            ): Boolean = size > MAX_PREPARED_COLUMNS
        }
    private val measuredWidths = mutableMapOf<MeasuredRunKey, Float>()

    fun draw(canvas: Canvas, column: ScrollColumn, side: TiqqunSide, frame: TiqqunColumnFrame, visibleRows: IntRange) {
        val key = PreparedColumnKey(column, side, frame.width, frame.letterSize)
        val prepared = preparedColumns.getOrPut(key) { prepareColumn(column, side, frame) }
        for (index in visibleRows) {
            val row = prepared.rows.getOrNull(index) ?: continue
            val baseline = frame.top + frame.rowHeight * (index + BASELINE_SHARE)
            if (side == TiqqunSide.WRITTEN) drawScoredLine(canvas, frame, baseline)
            drawRow(canvas, row, frame, baseline)
        }
    }

    private fun prepareColumn(column: ScrollColumn, side: TiqqunSide, frame: TiqqunColumnFrame): PreparedColumn {
        val rows = column.rows.map { row -> row.blocks.map { paintedBlock(it, side, frame.letterSize) } }
        // The songs may need wider rows than the common column; the whole column then shrinks together.
        val widest = rows.maxOf { blocks ->
            naturalTiqqunRowWidth(blocks.map { block -> block.map { it.size } }, frame.width)
        }
        val fit = if (side == TiqqunSide.WRITTEN) (frame.width / widest).coerceAtMost(1f) else 1f
        return PreparedColumn(
            rows.mapIndexed { index, blocks ->
                prepareRow(RowInk(blocks, column.rows[index].isOpen, fit, side), frame)
            },
        )
    }

    /** Aliyah names and perek and pasuk letters beside the rows, as printed tiqqunim place them. */
    fun drawMargin(
        canvas: Canvas,
        column: ScrollColumn,
        frame: TiqqunColumnFrame,
        margin: TiqqunMargin,
        visibleRows: IntRange,
    ) {
        ink.color = TIQQUN_MARGIN_INK
        ink.textSize = margin.textSize
        val lineHeight = margin.textSize * MARGIN_LINE_EMS
        val left = frame.right + margin.textSize / 2
        for (index in visibleRows) {
            val row = column.rows.getOrNull(index) ?: continue
            val lines = margin.notes.linesFor(row)
            val baseline = frame.top + frame.rowHeight * (index + BASELINE_SHARE) - lineHeight * (lines.size - 1) / 2
            lines.forEachIndexed { lineIndex, text ->
                ink.textScaleX = 1f
                ink.textScaleX = ((margin.width - margin.textSize) / ink.measureText(text)).coerceAtMost(1f)
                val y = baseline + lineHeight * lineIndex
                canvas.drawTextRun(text, 0, text.length, 0, text.length, left, y, true, ink)
            }
        }
    }

    private class RowInk(
        val blocks: List<List<PaintedWord>>,
        val isOpen: Boolean,
        val fit: Float,
        val side: TiqqunSide,
    )

    private fun prepareRow(row: RowInk, frame: TiqqunColumnFrame): PreparedRow {
        val placement = placeTiqqunRow(
            blocks = row.blocks.map { block ->
                block.map { TiqqunWordSize(it.size.width * row.fit, it.size.gapAfter * row.fit) }
            },
            columnWidth = frame.width,
            isOpen = row.isOpen,
            maxStretch = if (row.side == TiqqunSide.WRITTEN) MAX_LETTER_STRETCH else 1f,
        )
        val style = PreparedRowStyle(
            size = frame.letterSize * sideScale(row.side) * row.fit,
            widthScale = row.fit * placement.stretch,
            stretch = placement.stretch,
        )
        return PreparedRow(
            row.blocks.flatMapIndexed { blockIndex, block ->
                val offsets = placement.offsets[blockIndex]
                val groups = groupTiqqunWords(
                    block.map { word ->
                        TiqqunWordBatching(word.inUnit, row.side == TiqqunSide.WRITTEN && word.mergeable())
                    },
                    widenedSpaces = placement.extraWordSpace > BATCH_SPACE_EPSILON,
                )
                groups.map { group ->
                    if (group.end - group.start == 1) {
                        val word = block[group.start]
                        PreparedWord(word.runs, offsets[group.start], word.inUnit)
                    } else {
                        mergedWord(block, group, offsets[group.start])
                    }
                }
            },
            style,
        )
    }

    private fun drawRow(canvas: Canvas, row: PreparedRow, frame: TiqqunColumnFrame, baseline: Float) {
        for (word in row.words) {
            ink.color = if (word.inUnit) TIQQUN_INK else TIQQUN_OUTSIDE_INK
            ink.textScaleX = row.style.stretch
            drawWord(canvas, word, row.style, frame.right - word.offset, baseline)
        }
    }

    private fun drawWord(canvas: Canvas, word: PreparedWord, style: PreparedRowStyle, right: Float, baseline: Float) {
        var edge = right
        for (run in word.runs) {
            ink.textSize = style.size * run.scale
            val width = run.width * style.widthScale
            canvas.drawTextRun(run.text, 0, run.text.length, 0, run.text.length, edge - width, baseline, true, ink)
            if (run.broken) {
                line.color = TIQQUN_PARCHMENT
                val cut = baseline - style.size * BROKEN_LETTER_CUT
                canvas.drawRect(edge - width, cut, edge, cut + style.size * BROKEN_LETTER_GAP, line)
            }
            edge -= width
        }
    }

    private fun drawScoredLine(canvas: Canvas, frame: TiqqunColumnFrame, baseline: Float) {
        line.color = TIQQUN_SCORED
        val y = baseline - frame.letterSize * SCORED_LINE_RISE
        canvas.drawLine(frame.right - frame.width, y, frame.right, y, line)
    }

    private fun paintedBlock(words: List<ScrollWord>, side: TiqqunSide, letterSize: Float): List<PaintedWord> {
        ink.textScaleX = 1f
        val size = letterSize * sideScale(side)
        return words.mapNotNull { word ->
            val runs = letterRuns(word, side).map { run ->
                val measuredSize = size * run.scale
                val width = measuredWidths.getOrPut(MeasuredRunKey(run.text, measuredSize)) {
                    ink.textSize = measuredSize
                    ink.measureText(run.text)
                }
                LetterRun(run.text, run.scale, run.broken, width)
            }
            val text = runs.joinToString("") { it.text }
            val width = runs.sumOf { it.width.toDouble() }.toFloat()
            val gap = if (text.endsWith(MAQAF)) 0f else letterSize * WORD_SPACE_EMS
            if (text.isEmpty()) null else PaintedWord(runs, TiqqunWordSize(width, gap), word.inUnit)
        }
    }

    private fun letterRuns(word: ScrollWord, side: TiqqunSide): List<LetterRun> {
        val text = if (side == TiqqunSide.POINTED) word.pointedText(inputs) else word.writtenText(inputs)
        val special = word.special
        if (special == null || text != word.written) return listOf(LetterRun(text))
        val scale = when (special.form) {
            SpecialLetterForm.LARGE -> LARGE_LETTER
            SpecialLetterForm.SMALL -> SMALL_LETTER
            SpecialLetterForm.BROKEN -> 1f
        }
        return listOf(
            LetterRun(text.take(special.letter)),
            LetterRun(text[special.letter].toString(), scale, special.form == SpecialLetterForm.BROKEN),
            LetterRun(text.drop(special.letter + 1)),
        ).filter { it.text.isNotEmpty() }
    }
}

private fun PaintedWord.mergeable(): Boolean =
    runs.size == 1 && runs[0].scale == 1f && !runs[0].broken

/** Joins ordinary words with the exact font spaces their positions already use. */
private fun mergedWord(block: List<PaintedWord>, group: TiqqunWordGroup, offset: Float): PreparedWord {
    val text = StringBuilder()
    var width = 0f
    for (index in group.start until group.end) {
        if (index > group.start) {
            val gap = block[index - 1].size.gapAfter
            if (gap > 0f) {
                text.append(' ')
                width += gap
            }
        }
        val run = block[index].runs.single()
        text.append(run.text)
        width += run.width
    }
    return PreparedWord(
        runs = listOf(LetterRun(text.toString(), width = width)),
        offset = offset,
        inUnit = block[group.start].inUnit,
    )
}

private fun sideScale(side: TiqqunSide) = if (side == TiqqunSide.POINTED) POINTED_FIT else 1f

internal const val TIQQUN_ROW_HEIGHT_EMS = 1.55f
internal const val TIQQUN_PARCHMENT = 0xFFF1E4C6.toInt()
private const val TIQQUN_INK = 0xFF17130D.toInt()
private const val TIQQUN_OUTSIDE_INK = 0x9917130D.toInt()
private const val TIQQUN_MARGIN_INK = 0xFF6B4A1F.toInt()
private const val TIQQUN_SCORED = 0x426B4A1F
private const val MAQAF = '\u05BE'
private const val WORD_SPACE_EMS = 0.3f
private const val MAX_LETTER_STRETCH = 1.12f
private const val POINTED_FIT = 0.9f
private const val MARGIN_LINE_EMS = 1.1f
private const val BASELINE_SHARE = 0.68f
private const val SCORED_LINE_RISE = 0.62f
private const val LARGE_LETTER = 1.4f
private const val SMALL_LETTER = 0.65f
private const val BROKEN_LETTER_CUT = 0.34f
private const val BROKEN_LETTER_GAP = 0.05f
private const val BATCH_SPACE_EPSILON = 0.01f
private const val MAX_PREPARED_COLUMNS = 8
private const val LINKED_HASH_LOAD = 0.75f
