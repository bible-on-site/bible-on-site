package com.tanah.daily929.dev.reader.ui

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Typeface
import android.view.View
import com.tanah.daily929.dev.reader.text.TikkunKorimTextBuilder
import com.tanah.daily929.dev.reader.text.TikkunWord
import com.tanah.daily929.dev.reader.text.TikkunWordKind
import com.tanah.daily929.dev.reader.text.PasukSpanColor
import kotlin.math.floor

/**
 * The תיקון קוראים continuous-flow rendering surface — pesukim flow inline
 * in one justified column like a Torah scroll, exactly as the spec pins:
 * pasuk numbers stay visible as inline markers, {פ} ends the line with a
 * blank remainder (a full blank line when the break lands exactly on the
 * boundary), {ס} leaves a nine-letter gap. A tap anywhere toggles the marks —
 * the parent wires that — and leaving the mode always restores them.
 *
 * The layout is a hand-rolled greedy RTL word wrap with inter-word
 * justification because no platform widget combines continuous inline flow,
 * typed paragraph tokens, and per-word scale/color styling.
 */
class TikkunFlowView(
    context: Context,
) : View(context) {

    private class Line(
        val words: MutableList<PositionedWord> = mutableListOf(),
        var justify: Boolean = true,
    )

    private class PositionedWord(
        val word: TikkunWord,
        val renderedText: String,
        val width: Float,
        var x: Float = 0f,
        var line: Int = 0,
    )

    private val lines = mutableListOf<Line>()
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private var contentWidth = 0
    private var totalHeight = 0
    private var baseTextSizePx = 0f
    private var lineHeightPx = 0f
    private var stumaGapPx = 0f

    /** Runs after a measured reading layout — progress measurement re-evaluates there. */
    var onReadingLayout: (() -> Unit)? = null

    /** Rebuilds the layout inputs — the actual line break waits for measure. */
    fun render(words: List<TikkunWord>, marksHidden: Boolean, fontFactor: Double) {
        val spUnit = android.util.TypedValue.applyDimension(
            android.util.TypedValue.COMPLEX_UNIT_SP,
            1f,
            resources.displayMetrics,
        )
        baseTextSizePx = BASE_TIKKUN_SIZE_SP * fontFactor.toFloat() * spUnit
        lineHeightPx = baseTextSizePx * LINE_HEIGHT_SCALE
        paint.typeface = PasukTextRenderer.scriptureFont(context)

        // Resolve display text once — the marks toggle is a paint-time input.
        rawWords = words.map { word ->
            val text = when {
                word.kind != TikkunWordKind.TEXT -> ""
                marksHidden -> TikkunKorimTextBuilder.stripMarks(word.text)
                else -> word.text
            }
            PositionedWord(word, text, widthOf(word, text))
        }
        // The stuma gap measures nine typical letters at the base size.
        paint.textSize = baseTextSizePx
        stumaGapPx = paint.measureText(SAMPLE_NINE_LETTERS)
        linesDirty = true
        requestLayout()
        invalidate()
    }

    private var rawWords: List<PositionedWord> = emptyList()
    private var linesDirty = true

    /**
     * The canonical pasuk of the first drawable scripture word intersecting
     * [viewportTopPx] in this view's coordinates. Pasuk markers and paragraph
     * whitespace carry no progress metadata, exactly like the reference.
     */
    fun anchorPasukAt(viewportTopPx: Float): Int? {
        var anchor: Int? = null
        if (lines.isNotEmpty() && lineHeightPx > 0f) {
            val firstLine = floor((viewportTopPx - paddingTop) / lineHeightPx)
                .toInt()
                .coerceIn(0, lines.lastIndex)
            for (lineIndex in firstLine..lines.lastIndex) {
                val word = lines[lineIndex].words.firstOrNull { positioned ->
                    positioned.word.kind == TikkunWordKind.TEXT && positioned.word.pasukNum > 0
                }
                if (word != null) {
                    anchor = word.word.pasukNum
                    break
                }
            }
        }
        return anchor
    }

    /**
     * The bottom edge of drawable reading content in this view's coordinates,
     * excluding intentional trailing paragraph whitespace and the measurement
     * tail that exists only to keep the final line clear of chrome.
     */
    fun readingEndPx(): Float {
        val lastReadingLine = lines.indexOfLast { line ->
            line.words.any { positioned -> positioned.word.kind == TikkunWordKind.TEXT }
        }
        if (lastReadingLine < 0) {
            return 0f
        }
        return paddingTop + (lastReadingLine + 1) * lineHeightPx
    }

    private fun widthOf(word: TikkunWord, text: String): Float {
        if (word.kind != TikkunWordKind.TEXT) {
            return 0f
        }
        paint.textSize = baseTextSizePx * word.fontSizeScale
        paint.setFakeBoldText(word.bold)
        val width = paint.measureText(text)
        paint.setFakeBoldText(false)
        return width
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val width = MeasureSpec.getSize(widthMeasureSpec) - paddingLeft - paddingRight
        if (width > 0 && (width != contentWidth || linesDirty)) {
            contentWidth = width
            layoutLines()
        }
        setMeasuredDimension(
            MeasureSpec.getSize(widthMeasureSpec),
            totalHeight + paddingTop + paddingBottom,
        )
        post { onReadingLayout?.invoke() }
    }

    /** Greedy RTL line breaking with the typed paragraph tokens. */
    private fun layoutLines() {
        lines.clear()
        linesDirty = false
        var line = Line()
        var cursor = 0f
        var lineHasWords = false
        val spaceWidth = spaceWidth()

        // A pending stuma gap applies to the next word wherever it lands —
        // on the same line when it fits, otherwise indenting the next line.
        var pendingGap = 0f

        fun closeLine(justify: Boolean) {
            line.justify = justify
            lines.add(line)
            line = Line()
            cursor = 0f
            lineHasWords = false
        }

        for (positioned in rawWords) {
            when (positioned.word.kind) {
                TikkunWordKind.PTUHA -> {
                    // End the line unjustified. When the section ended exactly at a
                    // line boundary the fresh empty line closes instead — leaving the
                    // full blank line a Torah scroll shows in that case.
                    closeLine(justify = false)
                    pendingGap = 0f
                }
                TikkunWordKind.STUMA -> {
                    pendingGap += stumaGapPx
                }
                TikkunWordKind.TEXT -> {
                    val gap = pendingGap
                    val leading = gap + if (lineHasWords) spaceWidth else 0f
                    if (lineHasWords && cursor + leading + positioned.width > contentWidth) {
                        closeLine(justify = true)
                        // The gap rides to the next line as its indent — the stuma
                        // separation survives the wrap exactly like the reference.
                        cursor = gap
                    } else {
                        cursor += leading
                    }
                    positioned.x = cursor
                    positioned.line = lines.size
                    line.words.add(positioned)
                    cursor += positioned.width
                    lineHasWords = true
                    pendingGap = 0f
                }
            }
        }
        if (lineHasWords || line.words.isNotEmpty()) {
            // The final line never justifies — like the reference and print convention.
            closeLine(justify = false)
        }
        totalHeight = (lines.size * lineHeightPx).toInt() + lineHeightPx.toInt() / 2
    }

    private fun spaceWidth(): Float {
        paint.textSize = baseTextSizePx
        return paint.measureText(" ")
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        if (lines.isEmpty()) {
            return
        }
        val width = contentWidth
        paint.typeface = PasukTextRenderer.scriptureFont(context)
        for ((lineIndex, line) in lines.withIndex()) {
            val baseline = paddingTop + (lineIndex + 1) * lineHeightPx - lineHeightPx * 0.25f
            if (line.words.isEmpty()) {
                continue
            }
            // Justification distributes the slack over the inter-word gaps —
            // never the last line or a parsha-closing line.
            val slack = width - line.words.last().let { it.x + it.width }
            val gaps = line.words.size - 1
            val extra = if (line.justify && gaps > 0 && slack > 0) slack / gaps else 0f
            var shift = 0f
            for ((wordIndex, positioned) in line.words.withIndex()) {
                if (wordIndex > 0) {
                    shift += extra
                }
                // RTL pin: x measured from the RIGHT edge of the content column.
                val drawX = paddingLeft + width - positioned.x - positioned.width - shift
                paint.textSize = baseTextSizePx * positioned.word.fontSizeScale
                paint.color = inkOf(positioned.word)
                paint.setFakeBoldText(positioned.word.bold)
                canvas.drawText(positioned.renderedText, drawX, baseline, paint)
                paint.setFakeBoldText(false)
            }
        }
    }

    private fun inkOf(word: TikkunWord): Int = when (word.color) {
        PasukSpanColor.QRI -> QRI_INK
        else -> BODY_INK
    }

    /** Flow layout constants. */
    companion object {
        /** The tikkun flow shares the pasuk base size — font factor scales it live. */
        private const val BASE_TIKKUN_SIZE_SP = 18f

        /** Line height matches the list rows. */
        private const val LINE_HEIGHT_SCALE = 1.4f

        /** The stuma reference width — nine typical letters. */
        private const val SAMPLE_NINE_LETTERS = "אבגדהוזחט"

        private const val QRI_INK = 0xFF637598.toInt()
        private const val BODY_INK = 0xFF1A1A1A.toInt()
    }
}
