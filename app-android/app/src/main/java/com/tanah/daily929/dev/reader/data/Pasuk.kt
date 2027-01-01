package com.tanah.daily929.dev.reader.data

/**
 * One segment of a pasuk exactly as the bundled `tanah_pasuk_segment` shape
 * stores it. Canonical identity — segments are never mutated by display
 * transforms; masking, taamim variants and qri/ktiv presentation are pure
 * render-time projections over these values.
 */
class PasukSegment(
    /** The typed role of this segment. */
    val type: Type,

    /** The segment text — empty for paragraph markers. */
    val value: String,

    /**
     * Relative pairing offset between divergent qri/ktiv segment pairs:
     * +1 on the ktiv segment when the qri follows, −1 on the qri. Null for
     * ordinary text and paragraph markers. A qri segment carrying an offset
     * is by definition different from its ktiv — the exact condition the
     * display bracket rule keys on.
     */
    val pairedOffset: Int?,

    /** Optional display instruction for this exact raw segment, including its suffix. */
    readingToken: String? = null,
) {
    internal val reading = if (type == Type.QRI) NiqqudReading.decode(value, readingToken) else null

    // Masked names and alternative cantillation can change the clusters and their UTF-16 positions.
    internal fun featuresFor(text: String) = reading?.takeIf { it.text == text }?.features.orEmpty()

    /** Whether this qri segment diverges from its paired ktiv. */
    val isQriDifferentThanKtiv: Boolean get() = type == Type.QRI && pairedOffset != null

    /** The typed segment roles of the bundled schema. */
    enum class Type {
        /** Written text — may diverge from the read form. */
        KTIV,

        /** Read text — ordinary words are qri-only segments. */
        QRI,

        /** Parasha petucha marker {פ}. */
        PTUHA,

        /** Parasha setuma marker {ס}. */
        STUMA,
    }

    /** Segment-type parsing edge of the canonical schema. */
    companion object {
        /** Parses the schema's lowercase type string; unknown shapes degrade to qri exactly like the reference. */
        fun parseType(type: String?): Type = when (type) {
            "ktiv" -> Type.KTIV
            "ptuha" -> Type.PTUHA
            "stuma" -> Type.STUMA
            else -> Type.QRI
        }
    }
}

/**
 * A single pasuk within a perek — the canonical verse identity plus its
 * ordered segments. [text] is the plain concatenation built by the shared
 * join rules (used for copy/share and recitation matching); rich rendering
 * always walks [segments].
 */
class Pasuk(
    /** Canonical perek identity, 1-929. */
    val perekId: Int,

    /** The 1-based verse number within the perek. */
    val pasukNum: Int,

    /** Plain-text composition of the segments per the shared join rules. */
    val text: String,

    /** The ordered canonical segments. */
    val segments: List<PasukSegment>,

    /** Zero-based canonical position of the first segment in a clipped pasuk. */
    val segmentIndexOffset: Int = 0,
)
