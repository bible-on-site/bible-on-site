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

/** The place of one side of a column on its page, in pixels. */
internal class TiqqunColumnFrame(val right: Float, val top: Float, val width: Float, val letterSize: Float) {
    val rowHeight = letterSize * TIQQUN_ROW_HEIGHT_EMS
}

private class LetterRun(val text: String, val scale: Float = 1f, val broken: Boolean = false)

private class PaintedWord(val runs: List<LetterRun>, val size: TiqqunWordSize, val inUnit: Boolean)

/** Draws scroll columns row by row; rows are never wrapped to the screen. */
internal class TiqqunColumnPainter(private val inputs: PasukDisplayInputs, face: Typeface) {
    private val ink = Paint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG).apply { typeface = face }
    private val line = Paint()

    fun draw(canvas: Canvas, column: ScrollColumn, side: TiqqunSide, frame: TiqqunColumnFrame) {
        val rows = column.rows.map { row -> row.blocks.map { paintedBlock(it, side, frame.letterSize) } }
        // The songs may need wider rows than the common column; the whole column then shrinks together.
        val widest = rows.maxOf { blocks -> naturalWidth(blocks.flatten().map { it.size }) }
        val fit = if (side == TiqqunSide.WRITTEN) (frame.width / widest).coerceAtMost(1f) else 1f
        rows.forEachIndexed { index, blocks ->
            val baseline = frame.top + frame.rowHeight * (index + BASELINE_SHARE)
            if (side == TiqqunSide.WRITTEN) drawScoredLine(canvas, frame, baseline)
            drawRow(canvas, RowInk(blocks, column.rows[index].isOpen, fit, side), frame, baseline)
        }
    }

    /** Aliyah names and perek and pasuk letters beside the rows, as printed tiqqunim place them. */
    fun drawMargin(canvas: Canvas, column: ScrollColumn, frame: TiqqunColumnFrame, margin: TiqqunMargin) {
        ink.color = TIQQUN_MARGIN_INK
        ink.textSize = margin.textSize
        val lineHeight = margin.textSize * MARGIN_LINE_EMS
        val left = frame.right + margin.textSize / 2
        column.rows.forEachIndexed { index, row ->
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

    private fun drawRow(canvas: Canvas, row: RowInk, frame: TiqqunColumnFrame, baseline: Float) {
        if (row.blocks.isEmpty()) return
        val placement = placeTiqqunRow(
            blocks = row.blocks.map { block ->
                block.map { TiqqunWordSize(it.size.width * row.fit, it.size.gapAfter * row.fit) }
            },
            columnWidth = frame.width,
            isOpen = row.isOpen,
            maxStretch = if (row.side == TiqqunSide.WRITTEN) MAX_LETTER_STRETCH else 1f,
        )
        val size = frame.letterSize * sideScale(row.side) * row.fit
        row.blocks.forEachIndexed { blockIndex, block ->
            block.forEachIndexed { wordIndex, word ->
                ink.color = if (word.inUnit) TIQQUN_INK else TIQQUN_OUTSIDE_INK
                ink.textScaleX = placement.stretch
                drawWord(canvas, word, frame.right - placement.offsets[blockIndex][wordIndex], baseline, size)
            }
        }
    }

    private fun drawWord(canvas: Canvas, word: PaintedWord, right: Float, baseline: Float, size: Float) {
        var edge = right
        for (run in word.runs) {
            ink.textSize = size * run.scale
            val width = ink.measureText(run.text)
            canvas.drawTextRun(run.text, 0, run.text.length, 0, run.text.length, edge - width, baseline, true, ink)
            if (run.broken) {
                line.color = TIQQUN_PARCHMENT
                val cut = baseline - size * BROKEN_LETTER_CUT
                canvas.drawRect(edge - width, cut, edge, cut + size * BROKEN_LETTER_GAP, line)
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
            val runs = letterRuns(word, side)
            val text = runs.joinToString("") { it.text }
            val width = runs.sumOf { run ->
                ink.textSize = size * run.scale
                ink.measureText(run.text).toDouble()
            }.toFloat()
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

private fun sideScale(side: TiqqunSide) = if (side == TiqqunSide.POINTED) POINTED_FIT else 1f

internal const val TIQQUN_ROW_HEIGHT_EMS = 1.55f
internal const val TIQQUN_COLUMN_EMS = 19.5f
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
