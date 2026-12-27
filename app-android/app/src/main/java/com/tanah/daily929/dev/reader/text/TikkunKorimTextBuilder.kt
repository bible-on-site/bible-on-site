package com.tanah.daily929.dev.reader.text

import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.data.PasukSegment

/** How one unit participates in the תיקון קוראים flow. */
enum class TikkunWordKind {
    /** Regular drawable text. */
    TEXT,

    /**
     * {פ} — פרשה פתוחה: the current line ends with a blank remainder and the
     * following section starts at the RTL start of a new line. When the
     * section ends exactly at a line boundary, a full blank line is left instead.
     */
    PTUHA,

    /**
     * {ס} — פרשה סתומה: a gap of about nine Hebrew letters separates the
     * sections. The continuation stays on the same line when it fits;
     * otherwise it starts on the next line indented by the gap.
     */
    STUMA,
}

/**
 * One layout unit in the תיקון קוראים continuous flow — either a drawable
 * word carrying the styling of the pasuk segment it came from, or a typed
 * section-break token ({פ}/{ס}) produced from canonical segment markers.
 * Token entries never render text themselves; the layout engine turns them
 * into blank space exactly as a Torah scroll does.
 */
class TikkunWord(
    /** The word text — never contains spaces; maqaf-joined words stay one unit. Empty for tokens. */
    val text: String,

    /** Emission style and canonical identity of the piece. */
    private val style: TikkunWordStyle,

    /** Whether the word renders bold. */
    val bold: Boolean,

    /** Text word or a section-break token. */
    val kind: TikkunWordKind = TikkunWordKind.TEXT,
) {
    /** Convenience shape for pieces without merged canonical coverage. */
    constructor(
        text: String,
        color: PasukSpanColor?,
        fontSizeScale: Float,
        bold: Boolean,
        kind: TikkunWordKind = TikkunWordKind.TEXT,
        pasukNum: Int = 0,
    ) : this(text, TikkunWordStyle(color, fontSizeScale, pasukNum), bold, kind)

    /** Explicit span color role, or null for the theme body ink. */
    val color: PasukSpanColor? get() = style.color

    /** Font size as a fraction of the base pasuk size — 14/18 for notes and markers. */
    val fontSizeScale: Float get() = style.scale

    /** Canonical pasuk the word belongs to; 0 for pasuk markers and section tokens. */
    val pasukNum: Int get() = style.pasukNum

    /** The first 1-based canonical spoken segment this piece covers, or null for markers/tokens. */
    val canonicalSegmentIndex: Int? get() = style.canonicalSegmentIndex

    /** How many consecutive canonical spoken segments this shaped piece covers. */
    val canonicalSegmentCount: Int get() = style.canonicalSegmentCount

    /** Zero-based שניים מקרא rendered copy owning the piece, or null outside scripture copies. */
    val copyIndex: Int? get() = style.copyIndex

    /** Section-break token constants of the tikkun flow. */
    companion object {
        /** The {פ} (פתוחה) paragraph-break token. */
        val PTUHA_BREAK = TikkunWord("", null, 1f, false, TikkunWordKind.PTUHA)

        /** The {ס} (סתומה) nine-letter-gap token. */
        val STUMA_GAP = TikkunWord("", null, 1f, false, TikkunWordKind.STUMA)
    }
}

/** The emission style and canonical identity of one tikkun text piece. */
class TikkunWordStyle(
    /** Explicit span color role, or null for the theme body ink. */
    val color: PasukSpanColor?,

    /** Font size as a fraction of the base pasuk size. */
    val scale: Float,

    /** Canonical pasuk the piece belongs to. */
    val pasukNum: Int,

    /** The first 1-based canonical spoken segment this piece covers. */
    val canonicalSegmentIndex: Int? = null,

    /** How many consecutive canonical spoken segments this shaped piece covers. */
    val canonicalSegmentCount: Int = if (canonicalSegmentIndex == null) 0 else 1,

    /** Zero-based שניים מקרא rendered copy owning the piece. */
    val copyIndex: Int? = null,
)

/**
 * Builds the drawable word list for the continuous-flow תיקון קוראים view —
 * the exact port of the reference `TikkunKorimTextBuilder`. The word list
 * always carries the fully marked/cantillated text: it is the geometry input
 * for measurement and layout, so it must not vary with mark visibility —
 * hiding marks is a paint-time concern handled by [stripMarks] at the
 * drawable. Canonical pasuk text and segments are never touched.
 */
object TikkunKorimTextBuilder {

    /** Note and marker size as a fraction of the pasuk base — 14pt furniture over 18pt body. */
    const val NOTE_FONT_SCALE = 14f / 18f

    /**
     * Removes Hebrew niqqud and taamim while preserving letters, maqaf, sof
     * pasuq, and all spacing/word order. Stripped: U+0591–U+05BD
     * (taamim/accents), U+05BF–U+05C2 (niqqud), U+05C4–U+05C5 (marks),
     * U+05C7 (qamats qatan). Kept: U+05BE maqaf and U+05C3 sof pasuq —
     * punctuation, not vocalization.
     */
    fun stripMarks(text: String?): String {
        if (text.isNullOrEmpty()) {
            return ""
        }
        val builder = StringBuilder(text.length)
        for (c in text) {
            if (!isMark(c)) {
                builder.append(c)
            }
        }
        return builder.toString()
    }

    internal fun isMark(c: Char): Boolean =
        c in '\u0591'..'\u05BD' || // U+0591–U+05BD cantillation accents (taamim)
            c in '\u05BF'..'\u05C2' || // U+05BF–U+05C2 niqqud
            c in '\u05C4'..'\u05C5' || // U+05C4–U+05C5 upper/lower dots
            c == '\u05C7' // U+05C7 qamats qatan

    /**
     * Builds the word sequence for the whole perek — pesukim flow inline,
     * each preceded by its pasuk-marker word so verse identity is preserved.
     * Typed {פ}/{ס} segments become layout tokens rather than literal text.
     * When [repeatEachPasuk] is set (combined with שניים מקרא) every pasuk's
     * words emit twice with the marker shown only once per pair. Maqaf-joined
     * words remain a single word so the justified layout never breaks a maqaf
     * pair across lines.
     */
    fun buildWords(
        pesukim: List<Pasuk>,
        repeatEachPasuk: Boolean,
        inputs: PasukDisplayInputs,
        pasukNumeral: (Int) -> String,
    ): List<TikkunWord> {
        val words = mutableListOf<TikkunWord>()
        val copies = if (repeatEachPasuk) 2 else 1
        for (pasuk in pesukim) {
            // One marker is shared by the pair in שניים מקרא mode.
            words.add(TikkunWord(pasukNumeral(pasuk.pasukNum), PasukSpanColor.QRI, NOTE_FONT_SCALE, bold = true))
            for (copy in 0 until copies) {
                appendPasukWords(words, pasuk, inputs, copy)
            }
        }
        return words
    }

    /**
     * Walks the pasuk's typed segments exactly like the reference: section
     * markers stay layout tokens; text segments emit the same words the
     * styled display spans would show. In תיקון קוראים a tap anywhere toggles
     * marks and must never trigger selection or playback, so no gesture
     * identity rides the words beyond their canonical pasuk.
     */
    private fun appendPasukWords(
        words: MutableList<TikkunWord>,
        pasuk: Pasuk,
        inputs: PasukDisplayInputs,
        copyIndex: Int,
    ) {
        // Mirrors the display-span spacing: a text segment joins the previous
        // word with no space only when the previous segment ended in a maqaf;
        // section markers and empty segments never glue.
        var joinPrevious = false
        for (i in pasuk.segments.indices) {
            val segment = pasuk.segments[i]
            val displayValue = PasukDisplaySpans.displayValueOf(pasuk, segment, i, inputs.taamim, inputs.taamimMode)
            val canonicalSegmentIndex = pasuk.segmentIndexOffset + i + 1
            when (segment.type) {
                PasukSegment.Type.PTUHA -> words.add(TikkunWord.PTUHA_BREAK)
                PasukSegment.Type.STUMA -> words.add(TikkunWord.STUMA_GAP)
                PasukSegment.Type.QRI -> if (segment.isQriDifferentThanKtiv) {
                    // Qri differs from ktiv: "(קְרִי: value)" — the note label
                    // pieces glue to the value with no space before ")".
                    val noteStyle = TikkunWordStyle(
                        PasukSpanColor.QRI,
                        NOTE_FONT_SCALE,
                        pasuk.pasukNum,
                        canonicalSegmentIndex = null,
                        copyIndex = copyIndex,
                    )
                    appendText(words, PasukDisplaySpans.QRI_OPEN, noteStyle, joinPrevious)
                    appendText(
                        words, DivineNameMasking.maskText(displayValue, inputs.masking),
                        TikkunWordStyle(
                            PasukSpanColor.QRI,
                            1f,
                            pasuk.pasukNum,
                            canonicalSegmentIndex,
                            copyIndex = copyIndex,
                        ),
                        glueToPrevious = false,
                    )
                    appendText(words, PasukDisplaySpans.QRI_CLOSE, noteStyle, glueToPrevious = true)
                } else {
                    appendText(
                        words, DivineNameMasking.maskText(displayValue, inputs.masking),
                        TikkunWordStyle(
                            null,
                            1f,
                            pasuk.pasukNum,
                            canonicalSegmentIndex,
                            copyIndex = copyIndex,
                        ),
                        joinPrevious,
                    )
                }
                PasukSegment.Type.KTIV -> {
                    appendText(
                        words, DivineNameMasking.maskText(displayValue, inputs.masking),
                        TikkunWordStyle(
                            null,
                            1f,
                            pasuk.pasukNum,
                            canonicalSegmentIndex,
                            copyIndex = copyIndex,
                        ),
                        joinPrevious,
                    )
                }
            }
            joinPrevious = displayValue.endsWith('\u05BE')
        }
    }

    /**
     * Splits a text piece into space-free words. The first word glues onto
     * the previous word when [glueToPrevious] is set (maqaf runs and the
     * closing ")" of a qri note); empty pieces emit nothing.
     */
    private fun appendText(
        words: MutableList<TikkunWord>,
        text: String?,
        style: TikkunWordStyle,
        glueToPrevious: Boolean,
    ) {
        if (text.isNullOrEmpty()) {
            return
        }
        var glue = glueToPrevious
        for (piece in text.split(' ').filter { it.isNotEmpty() }) {
            if (glue && words.isNotEmpty() && words.last().kind == TikkunWordKind.TEXT) {
                val last = words.removeAt(words.size - 1)
                words.add(
                    TikkunWord(
                        last.text + piece,
                        TikkunWordStyle(
                            last.color,
                            last.fontSizeScale,
                            last.pasukNum,
                            canonicalSegmentIndex = last.canonicalSegmentIndex,
                            canonicalSegmentCount = mergedCanonicalSegmentCount(last, style),
                            copyIndex = last.copyIndex,
                        ),
                        last.bold,
                        last.kind,
                    ),
                )
            } else {
                words.add(
                    TikkunWord(piece, style, bold = false),
                )
            }
            glue = false
        }
    }

    /**
     * The contiguous canonical coverage of a maqaf/glued piece. Multiple pieces of
     * one segment keep that segment once; a cross-segment maqaf union extends the range.
     */
    private fun mergedCanonicalSegmentCount(last: TikkunWord, style: TikkunWordStyle): Int {
        val firstIndex = last.canonicalSegmentIndex
        val pieceIndex = style.canonicalSegmentIndex
        return when {
            firstIndex == null -> 0
            pieceIndex == null -> last.canonicalSegmentCount
            else -> {
                val firstEnd = firstIndex + last.canonicalSegmentCount
                val pieceEnd = pieceIndex + 1
                maxOf(firstEnd, pieceEnd) - firstIndex
            }
        }
    }
}
