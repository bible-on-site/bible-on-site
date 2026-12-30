package com.tanah.daily929.dev.reader.text

import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.data.PasukSegment

/**
 * The chromatic roles a display span can carry — the platform renderer maps
 * these onto the themed palette, which is exactly how the reference keys its
 * light/dark pairs. Keeping the palette out of the pure builder lets host
 * tests pin structure without a theme.
 */
enum class PasukSpanColor {
    /** Ordinary body ink — themed by the renderer. */
    BODY,

    /** Qri bracket ink — #637598 light / #8FA3C8 dark. */
    QRI,

    /** Reciting word ink — #1c427b light / #AACBFF dark. */
    RECITING,

    /** Parsha-marker ink — #9a92d1 light / #C3BBF2 dark. */
    MASORA_MARK,
}

/** The reciting-word background roles — resolved against selection state by the renderer. */
enum class PasukSpanBackground {
    /** #e9eff8 light / #2C4569 dark. */
    RECITING,

    /** Stronger tint on a selected row — #a8cbf4 light / #3D5A80 dark. */
    RECITING_SELECTED,

    /** Segment cited by a Tanahpedia occurrence. */
    OCCURRENCE,
}

/** One styled run of pasuk display text — the platform-neutral twin of the reference MAUI Span. */
class PasukDisplaySpan(
    /** The exact display text of the run. */
    val text: String,

    /** The chromatic role, null for default body ink. */
    val color: PasukSpanColor? = null,

    /** The reciting-word background role, null for no background. */
    val background: PasukSpanBackground? = null,

    /** Absolute size in sp when the reference pins one (qri bracket furniture), null to inherit. */
    val fixedSizeSp: Int? = null,

    /** Bold weight — the reciting word on a selected row, parsha markers. */
    val bold: Boolean = false,
)

/** One canonical spoken segment's UTF-16 range inside a rendered pasuk row. */
internal data class PasukCanonicalSegmentRange(
    /** The 1-based canonical segment index, including any clipped-pasuk offset. */
    val canonicalIndex: Int,

    /** Inclusive UTF-16 start offset in the rendered row text. */
    val start: Int,

    /** Exclusive UTF-16 end offset in the rendered row text. */
    val end: Int,

    /** The canonical segment role; fixtures that do not exercise qri/ktiv default to qri. */
    val segmentType: PasukSegment.Type = PasukSegment.Type.QRI,
)

/**
 * The segment-walking display projection of the reference `Pasuk.BuildFormattedText`,
 * ported exactly: ktiv always shows the written text; a divergent qri renders
 * `(קְרִי: value)` in bracket furniture immediately after its ktiv; ordinary
 * qri renders plainly; parsha markers render ` {פ} ` / ` {ס} ` bold in the
 * masora tint. Divine-name masking and עשרת הדברות variants are display-time
 * projections over canonical segment values — segments are never mutated.
 *
 * All behavioral inputs are explicit parameters, so the pure function is the
 * whole contract: ambient theme, reciting position, selection, masking
 * options, taamim table and mode. Re-rendering on any input change replaces
 * the reference's global revision/cache invalidation machinery.
 */
object PasukDisplaySpans {

    /** The bracket furniture size the reference pins — absolute, not scaled. */
    const val QRI_FURNITURE_SIZE_SP = 14

    /** The qri bracket label, exactly as the reference renders it. */
    const val QRI_OPEN = "(קְרִי: "

    /** The closing bracket of a qri annotation. */
    const val QRI_CLOSE = ")"

    /**
     * Builds the ordered display spans of [pasuk]. [recitingSegment] is the
     * 1-based canonical segment index of the recitation playback position, or
     * null outside playback; [taamim] may be null when the table is not yet
     * loaded, which degrades variants to canonical display.
     */
    fun build(
        pasuk: Pasuk,
        inputs: PasukDisplayInputs,
        recitingSegment: Int? = null,
        selected: Boolean = false,
        highlightedSegments: IntRange? = null,
    ): List<PasukDisplaySpan> {
        val occurrence = highlightedSegments?.takeIf { it.first >= 0 && !it.isEmpty() }
        val accumulator = SpanAccumulator(inputs, recitingSegment, selected, occurrence)
        for (index in pasuk.segments.indices) {
            accumulator.appendSegment(pasuk, index)
        }
        return accumulator.finish()
    }

    /**
     * The character range of every qri segment inside [rendered], keyed by its
     * 1-based canonical index — the tap targets of word recitation.
     */
    fun qriRanges(
        pasuk: Pasuk,
        inputs: PasukDisplayInputs,
        rendered: String,
        from: Int = 0,
    ): Map<Int, IntRange> = canonicalSegmentRanges(pasuk, inputs, rendered, from)
        .filter { it.segmentType == PasukSegment.Type.QRI }
        .associate { it.canonicalIndex to (it.start until it.end) }

    /**
     * The ordered character ranges of every visible spoken canonical segment inside
     * [rendered]. The ranges walk the exact display-composition structure instead of
     * searching for substrings, so parsha furniture, repeated words, masking and qri
     * brackets can never relocate a segment into neighboring non-scripture text.
     */
    internal fun canonicalSegmentRanges(
        pasuk: Pasuk,
        inputs: PasukDisplayInputs,
        rendered: String,
        from: Int = 0,
    ): List<PasukCanonicalSegmentRange> {
        var cursor = from
        val ranges = mutableListOf<PasukCanonicalSegmentRange>()
        for ((index, segment) in pasuk.segments.withIndex()) {
            val displayValue = displayValueOf(pasuk, segment, index, inputs.taamim, inputs.taamimMode)
            val canonicalIndex = pasuk.canonicalSegmentIndex(index)
            when (segment.type) {
                PasukSegment.Type.KTIV -> if (segment.value.isNotEmpty()) {
                    val start = cursor
                    cursor += DivineNameMasking.maskText(displayValue, inputs.masking).length
                    ranges += PasukCanonicalSegmentRange(canonicalIndex, start, cursor, segment.type)
                }
                PasukSegment.Type.QRI -> if (segment.isQriDifferentThanKtiv) {
                    cursor += QRI_OPEN.length
                    if (segment.value.isNotEmpty()) {
                        val start = cursor
                        cursor += DivineNameMasking.maskText(displayValue, inputs.masking).length
                        ranges += PasukCanonicalSegmentRange(canonicalIndex, start, cursor, segment.type)
                    }
                    cursor += QRI_CLOSE.length
                } else if (segment.value.isNotEmpty()) {
                    val start = cursor
                    cursor += DivineNameMasking.maskText(displayValue, inputs.masking).length
                    ranges += PasukCanonicalSegmentRange(canonicalIndex, start, cursor, segment.type)
                }
                PasukSegment.Type.PTUHA -> cursor += " {פ} ".length
                PasukSegment.Type.STUMA -> cursor += " {ס} ".length
            }
            val isLast = index == pasuk.segments.size - 1
            if (requiresJoinSpace(segment, displayValue, isLast)) {
                cursor++
            }
        }
        // The renderer concatenates the same span model byte-for-byte. If the structural
        // walk ever diverges from the actual row, no anchor is better than a false one.
        return ranges.takeIf { cursor == rendered.length } ?: emptyList()
    }

    private fun requiresJoinSpace(
        segment: PasukSegment,
        displayValue: String,
        isLast: Boolean,
    ): Boolean = when {
        isLast -> false
        carriesOwnSpacing(segment.type) -> false
        else -> segment.value.isNotEmpty() && !displayValue.endsWith(DivineNameForms.MAQAF)
    }

    private fun carriesOwnSpacing(type: PasukSegment.Type): Boolean =
        type == PasukSegment.Type.PTUHA || type == PasukSegment.Type.STUMA

    private class SpanAccumulator(
        private val inputs: PasukDisplayInputs,
        private val recitingSegment: Int?,
        private val selected: Boolean,
        private val highlightedSegments: IntRange?,
    ) {
        private val spans = mutableListOf<PasukDisplaySpan>()
        private val plain = StringBuilder()

        fun appendSegment(pasuk: Pasuk, listIndex: Int) {
            val segment = pasuk.segments[listIndex]
            val displayValue = PasukDisplaySpans.displayValueOf(
                pasuk,
                segment,
                listIndex,
                inputs.taamim,
                inputs.taamimMode,
            )
            val canonicalIndex = pasuk.canonicalSegmentIndex(listIndex)
            val occurrence = highlightedSegments?.contains(canonicalIndex - 1) == true
            when (segment.type) {
                PasukSegment.Type.KTIV -> if (segment.value.isNotEmpty()) appendWord(displayValue, occurrence)
                PasukSegment.Type.QRI -> appendQri(segment, displayValue, canonicalIndex, occurrence)
                PasukSegment.Type.PTUHA -> appendParshaMarker(" {פ} ", occurrence)
                PasukSegment.Type.STUMA -> appendParshaMarker(" {ס} ", occurrence)
            }
            val isLast = listIndex == pasuk.segments.size - 1
            if (requiresJoinSpace(segment, displayValue, isLast)) {
                plain.append(' ')
            }
        }

        fun finish(): List<PasukDisplaySpan> {
            flushPlain()
            return spans
        }

        private fun appendQri(segment: PasukSegment, displayValue: String, canonicalIndex: Int, occurrence: Boolean) {
            if (segment.isQriDifferentThanKtiv) {
                appendDivergentQri(displayValue, canonicalIndex, occurrence)
            } else {
                appendOrdinaryQri(segment, displayValue, canonicalIndex, occurrence)
            }
        }

        private fun appendDivergentQri(displayValue: String, canonicalIndex: Int, occurrence: Boolean) {
            // Qri differs from ktiv: "(קְרִי: value)" with bracket furniture.
            flushPlain()
            spans.add(
                PasukDisplaySpan(
                    text = PasukDisplaySpans.QRI_OPEN,
                    color = PasukSpanColor.QRI,
                    fixedSizeSp = PasukDisplaySpans.QRI_FURNITURE_SIZE_SP,
                ),
            )
            val variantReciting = recitingSegment == canonicalIndex
            spans.add(
                PasukDisplaySpan(
                    text = DivineNameMasking.maskText(displayValue, inputs.masking),
                    color = if (variantReciting) PasukSpanColor.RECITING else PasukSpanColor.QRI,
                    background = wordBackground(variantReciting, occurrence),
                    bold = variantReciting && selected,
                ),
            )
            spans.add(
                PasukDisplaySpan(
                    text = PasukDisplaySpans.QRI_CLOSE,
                    color = PasukSpanColor.QRI,
                    fixedSizeSp = PasukDisplaySpans.QRI_FURNITURE_SIZE_SP,
                ),
            )
        }

        private fun appendOrdinaryQri(
            segment: PasukSegment,
            displayValue: String,
            canonicalIndex: Int,
            occurrence: Boolean,
        ) {
            if (segment.value.isEmpty()) {
                return
            }
            if (recitingSegment == canonicalIndex) {
                flushPlain()
                spans.add(
                    PasukDisplaySpan(
                        text = DivineNameMasking.maskText(displayValue, inputs.masking),
                        color = PasukSpanColor.RECITING,
                        background = PasukDisplaySpans.recitingBackground(selected),
                        bold = selected,
                    ),
                )
            } else {
                appendWord(displayValue, occurrence)
            }
        }

        private fun appendWord(displayValue: String, occurrence: Boolean) {
            val text = DivineNameMasking.maskText(displayValue, inputs.masking)
            if (occurrence) {
                flushPlain()
                spans.add(PasukDisplaySpan(text, background = PasukSpanBackground.OCCURRENCE))
            } else {
                plain.append(text)
            }
        }

        private fun wordBackground(reciting: Boolean, occurrence: Boolean): PasukSpanBackground? = when {
            reciting -> PasukDisplaySpans.recitingBackground(selected)
            occurrence -> PasukSpanBackground.OCCURRENCE
            else -> null
        }

        private fun appendParshaMarker(text: String, occurrence: Boolean) {
            flushPlain()
            spans.add(
                PasukDisplaySpan(
                    text = text,
                    color = PasukSpanColor.MASORA_MARK,
                    background = wordBackground(reciting = false, occurrence = occurrence),
                    bold = true,
                ),
            )
        }

        private fun flushPlain() {
            if (plain.isNotEmpty()) {
                spans.add(PasukDisplaySpan(plain.toString()))
                plain.clear()
            }
        }
    }

    /**
     * The display variant of the segment at [listIndex] — canonical coordinate
     * lookup keyed by 1-based position inside the canonical pasuk, including
     * when its display segment list is clipped to a reading unit.
     */
    internal fun displayValueOf(
        pasuk: Pasuk,
        segment: PasukSegment,
        listIndex: Int,
        taamim: TaamimVariantsTable?,
        mode: TaamimMode,
    ): String {
        if (segment.type != PasukSegment.Type.KTIV && segment.type != PasukSegment.Type.QRI) {
            return segment.value
        }
        val canonicalIndex = pasuk.canonicalSegmentIndex(listIndex)
        return taamim?.displayValue(pasuk.perekId, pasuk.pasukNum, canonicalIndex, segment.value, mode)
            ?: segment.value
    }

    private fun Pasuk.canonicalSegmentIndex(listIndex: Int): Int = segmentIndexOffset + listIndex + 1

    private fun recitingBackground(selected: Boolean): PasukSpanBackground =
        if (selected) PasukSpanBackground.RECITING_SELECTED else PasukSpanBackground.RECITING
}
