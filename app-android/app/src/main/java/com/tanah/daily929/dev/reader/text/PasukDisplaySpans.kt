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
    ): List<PasukDisplaySpan> {
        val spans = mutableListOf<PasukDisplaySpan>()
        val plain = StringBuilder()

        fun flushPlain() {
            if (plain.isEmpty()) {
                return
            }
            spans.add(PasukDisplaySpan(plain.toString()))
            plain.clear()
        }

        val segments = pasuk.segments
        for (i in segments.indices) {
            val segment = segments[i]
            val isLast = i == segments.size - 1
            val displayValue = displayValueOf(pasuk, segment, i, inputs.taamim, inputs.taamimMode)

            when (segment.type) {
                PasukSegment.Type.KTIV -> {
                    // Ktiv: always show the written text — masked for display only.
                    if (segment.value.isNotEmpty()) {
                        plain.append(DivineNameMasking.maskText(displayValue, inputs.masking))
                    }
                }
                PasukSegment.Type.QRI -> {
                    if (segment.isQriDifferentThanKtiv) {
                        // Qri differs from ktiv: "(קְרִי: value)" with bracket furniture.
                        flushPlain()
                        spans.add(
                            PasukDisplaySpan(
                                text = QRI_OPEN,
                                color = PasukSpanColor.QRI,
                                fixedSizeSp = QRI_FURNITURE_SIZE_SP,
                            ),
                        )
                        val variantReciting = recitingSegment == i + 1
                        spans.add(
                            PasukDisplaySpan(
                                text = DivineNameMasking.maskText(displayValue, inputs.masking),
                                color = if (variantReciting) PasukSpanColor.RECITING else PasukSpanColor.QRI,
                                background = if (variantReciting) recitingBackground(selected) else null,
                                bold = variantReciting && selected,
                            ),
                        )
                        spans.add(
                            PasukDisplaySpan(
                                text = QRI_CLOSE,
                                color = PasukSpanColor.QRI,
                                fixedSizeSp = QRI_FURNITURE_SIZE_SP,
                            ),
                        )
                    } else if (segment.value.isNotEmpty()) {
                        if (recitingSegment == i + 1) {
                            flushPlain()
                            spans.add(
                                PasukDisplaySpan(
                                    text = DivineNameMasking.maskText(displayValue, inputs.masking),
                                    color = PasukSpanColor.RECITING,
                                    background = recitingBackground(selected),
                                    bold = selected,
                                ),
                            )
                        } else {
                            plain.append(DivineNameMasking.maskText(displayValue, inputs.masking))
                        }
                    }
                }
                PasukSegment.Type.PTUHA -> {
                    flushPlain()
                    spans.add(
                        PasukDisplaySpan(
                            text = " {פ} ",
                            color = PasukSpanColor.MASORA_MARK,
                            bold = true,
                        ),
                    )
                }
                PasukSegment.Type.STUMA -> {
                    flushPlain()
                    spans.add(
                        PasukDisplaySpan(
                            text = " {ס} ",
                            color = PasukSpanColor.MASORA_MARK,
                            bold = true,
                        ),
                    )
                }
            }

            // Space after the segment unless it is last, a parsha marker
            // (which carries its own spaces), maqaf-terminated, or empty.
            if (!isLast &&
                segment.type != PasukSegment.Type.PTUHA &&
                segment.type != PasukSegment.Type.STUMA &&
                !displayValue.endsWith('\u05BE') &&
                segment.value.isNotEmpty()
            ) {
                plain.append(' ')
            }
        }

        flushPlain()
        return spans
    }

    /**
     * The display variant of the segment at [listIndex] — canonical coordinate
     * lookup keyed by 1-based position inside the pasuk. Reading-unit clips
     * (recitation slices, a later slice) rebase the coordinate exactly like
     * the reference's SegmentIndexOffset; unclipped pesukim are offset zero.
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
        return taamim?.displayValue(pasuk.perekId, pasuk.pasukNum, listIndex + 1, segment.value, mode)
            ?: segment.value
    }

    private fun recitingBackground(selected: Boolean): PasukSpanBackground =
        if (selected) PasukSpanBackground.RECITING_SELECTED else PasukSpanBackground.RECITING
}
