package com.tanah.daily929.dev.reader.ui

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.view.View
import com.tanah.daily929.dev.reader.model.PasukAnchorProgression
import com.tanah.daily929.dev.reader.model.PasukViewportAnchor
import com.tanah.daily929.dev.reader.text.TikkunKorimTextBuilder
import com.tanah.daily929.dev.reader.text.TikkunWord
import com.tanah.daily929.dev.reader.text.TikkunWordKind
import com.tanah.daily929.dev.shell.theme.AlHeperekFace
import kotlin.math.floor

/** A flow-local vertical target of one scripture line. */
internal data class TikkunScrollTarget(
    val topPx: Float,
    val heightPx: Float,
)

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
    private val regularFace = AlHeperekFace.Regular.load(context)
    private val boldFace = AlHeperekFace.Bold.load(context)
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { typeface = regularFace }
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
        paint.typeface = regularFace
        paint.textSize = baseTextSizePx
        stumaGapPx = paint.measureText(SAMPLE_NINE_LETTERS)
        linesDirty = true
        requestLayout()
        invalidate()
    }

    private var rawWords: List<PositionedWord> = emptyList()
    private var linesDirty = true
    internal val anchorGeometry = AnchorGeometry()

    /**
     * The canonical pasuk position of the first drawable scripture line at
     * [viewportTopPx]. The fraction counts rendered scripture words, including
     * repeated שניים מקרא copies in flow order, so it remains meaningful after
     * the flow is rewrapped by a fold or resize. Pasuk markers and paragraph
     * whitespace carry no progress metadata, exactly like the reference.
     */
    internal fun anchorAt(viewportTopPx: Float): PasukViewportAnchor? = anchorGeometry.anchorAt(viewportTopPx)

    /**
     * Returns the flow-local line target of [pasukNum]. A precise fraction is
     * resolved back to its scripture word after rewrap; a whole-pasuk landing
     * includes the pasuk marker line when one is rendered.
     */
    internal fun scrollTargetPasuk(pasukNum: Int, fractionMilli: Int?): TikkunScrollTarget? =
        anchorGeometry.scrollTargetPasuk(pasukNum, fractionMilli)

    /** Canonical anchor measurement over the private shaped-flow model. */
    internal inner class AnchorGeometry {
        /** Whether the current logical flow owns [pasukNum], even before its first measure completes. */
        fun containsPasuk(pasukNum: Int): Boolean = rawWords.any { positioned ->
            positioned.word.kind == TikkunWordKind.TEXT && positioned.word.pasukNum == pasukNum
        }

        /** Measures the first drawable scripture line at [viewportTopPx]. */
        fun anchorAt(viewportTopPx: Float): PasukViewportAnchor? {
            val positioned = firstTextWordAt(viewportTopPx)
            return positioned?.let { word ->
                val pasukNum = word.word.pasukNum
                val indices = textWordIndices(pasukNum)
                val wordIndex = rawWords.indexOfFirst { it === word }
                val ordinal = indices.indexOf(wordIndex)
                if (ordinal < 0) {
                    null
                } else {
                    PasukViewportAnchor(
                        pasukNum,
                        PasukAnchorProgression.measuredFractionMilli(
                            occurrenceIndex = 0,
                            unitIndex = ordinal,
                            occurrenceUnitCounts = listOf(indices.size),
                        ),
                    )
                }
            }
        }

        /** Resolves [fractionMilli] back to the line containing its scripture word after rewrap. */
        fun scrollTargetPasuk(pasukNum: Int, fractionMilli: Int?): TikkunScrollTarget? {
            val indices = if (lines.isNotEmpty() && lineHeightPx > 0f) textWordIndices(pasukNum) else emptyList()
            val location = if (indices.isEmpty()) {
                null
            } else {
                PasukAnchorProgression.locate(fractionMilli ?: 0, occurrenceUnitCounts = listOf(indices.size))
            }
            val positioned = location?.let { anchorLocation ->
                val scriptureIndex = indices[anchorLocation.unitIndex]
                val targetIndex = if (fractionMilli == null) {
                    markerIndexBefore(scriptureIndex) ?: scriptureIndex
                } else {
                    scriptureIndex
                }
                rawWords.getOrNull(targetIndex)
            }
            return positioned?.let {
                TikkunScrollTarget(
                    topPx = paddingTop + it.line * lineHeightPx,
                    heightPx = lineHeightPx,
                )
            }
        }

        private fun firstTextWordAt(
            viewportTopPx: Float,
        ): PositionedWord? = if (lines.isEmpty() || lineHeightPx <= 0f) {
            null
        } else {
            val firstLine = floor((viewportTopPx - paddingTop) / lineHeightPx)
                .toInt()
                .coerceIn(0, lines.lastIndex)
            val upcoming = (firstLine..lines.lastIndex).asSequence()
                .mapNotNull { lineIndex -> textWordAt(lineIndex, fromEnd = false) }
                .firstOrNull()
            val trailingStart = (firstLine - 1).coerceAtMost(lines.lastIndex)
            val trailing = if (trailingStart < 0) {
                null
            } else {
                // Intentional trailing whitespace has no upcoming scripture. The end of
                // the last realized pasuk remains the canonical reading edge there.
                (trailingStart downTo 0).asSequence()
                    .mapNotNull { lineIndex -> textWordAt(lineIndex, fromEnd = true) }
                    .firstOrNull()
            }
            upcoming ?: trailing
        }

        private fun textWordAt(lineIndex: Int, fromEnd: Boolean): PositionedWord? {
            val words = lines[lineIndex].words
            return if (fromEnd) {
                words.lastOrNull(::isScriptureWord)
            } else {
                words.firstOrNull(::isScriptureWord)
            }
        }

        private fun isScriptureWord(positioned: PositionedWord): Boolean =
            positioned.word.kind == TikkunWordKind.TEXT && positioned.word.pasukNum > 0

        private fun markerIndexBefore(scriptureIndex: Int): Int? {
            for (index in scriptureIndex - 1 downTo 0) {
                val positioned = rawWords[index]
                if (positioned.word.kind == TikkunWordKind.TEXT) {
                    return index.takeIf { positioned.word.pasukNum == 0 }
                }
            }
            return null
        }

        private fun textWordIndices(pasukNum: Int): List<Int> = rawWords.mapIndexedNotNull { index, positioned ->
            if (positioned.word.kind == TikkunWordKind.TEXT && positioned.word.pasukNum == pasukNum) index else null
        }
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
        paint.typeface = if (word.bold) boldFace else regularFace
        return paint.measureText(text)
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
        paint.typeface = regularFace
        paint.textSize = baseTextSizePx
        return paint.measureText(" ")
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        if (lines.isEmpty()) {
            return
        }
        val width = contentWidth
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
                paint.typeface = if (positioned.word.bold) boldFace else regularFace
                canvas.drawText(positioned.renderedText, drawX, baseline, paint)
            }
        }
    }

    private fun inkOf(word: TikkunWord): Int {
        val dark = ReaderTheme.isDark(context)
        return PasukTextRenderer.inkOf(word.color, dark, ReaderTheme.bodyInk(dark))
    }

    /** Flow layout constants. */
    companion object {
        /** The tikkun flow shares the pasuk base size — font factor scales it live. */
        private const val BASE_TIKKUN_SIZE_SP = 18f

        /** Line height matches the list rows. */
        private const val LINE_HEIGHT_SCALE = 1.4f

        /** The stuma reference width — nine typical letters. */
        private const val SAMPLE_NINE_LETTERS = "אבגדהוזחט"
    }
}
