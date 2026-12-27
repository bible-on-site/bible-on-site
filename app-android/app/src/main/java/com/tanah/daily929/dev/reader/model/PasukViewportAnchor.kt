package com.tanah.daily929.dev.reader.model

/**
 * The canonical reading position inside one pasuk.
 *
 * [intraPasukFractionMilli] is a thousandth of the pasuk's canonical spoken-segment
 * progression within one rendered copy, never a pixel offset and never a coordinate
 * over concatenated שניים מקרא copies. Canonical segments keep the value meaningful
 * across row mode, תיקון קוראים, masking, taamim variants, font scaling and rewraps.
 * [copyIndex] separately remembers which repeated שניים מקרא rendering owned a
 * measured position; restoration clamps it away when the new display shape has fewer
 * copies. Null fraction means an explicit whole-pasuk landing whose target is the
 * pasuk start, so copy identity is meaningful only together with a measured fraction.
 */
data class PasukViewportAnchor(
    val pasukNum: Int,
    val intraPasukFractionMilli: Int? = null,
    val copyIndex: Int? = null,
) {
    init {
        require(pasukNum > 0) { "Pasuk anchors are 1-based positive pasuk numbers" }
        require(
            intraPasukFractionMilli == null ||
                intraPasukFractionMilli in 0 until PasukAnchorProgression.FRACTION_SCALE,
        ) { "Intra-pasuk fractions use the half-open range 0..<1000" }
        require(copyIndex == null || copyIndex >= 0) { "Pasuk anchor copies are zero-based" }
        require(copyIndex == null || intraPasukFractionMilli != null) {
            "Pasuk anchor copies belong to measured intra-pasuk progression"
        }
    }
}

/** Pure progression and viewport math shared by row-mode and tikkun-flow anchor measurement. */
internal object PasukAnchorProgression {
    const val FRACTION_SCALE = 1000

    /**
     * Measures [unitIndex] as a thousandth of one copy's canonical units. Out-of-range
     * input clamps to the nearest real unit so layout probes can never corrupt the durable anchor.
     */
    fun measuredFractionMilli(unitIndex: Int, unitCount: Int): Int {
        if (unitCount <= 0) return 0
        val boundedUnit = unitIndex.coerceIn(0, unitCount - 1)
        return roundedRatioMilli(boundedUnit, unitCount).coerceIn(0, FRACTION_SCALE - 1)
    }

    /**
     * Locates the canonical unit represented by [fractionMilli]. Empty input has no
     * restorable unit and returns null; corrupt proportions clamp to an edge.
     */
    fun locate(fractionMilli: Int, unitCount: Int): Int? {
        if (unitCount <= 0) {
            return null
        }
        val boundedFraction = fractionMilli.coerceIn(0, FRACTION_SCALE - 1)
        return roundedUnitIndex(boundedFraction, unitCount)
    }

    /** The bounded scroll position that places a measured content offset at the reading edge. */
    fun clampedScrollTarget(
        contentTopPx: Int,
        targetOffsetPx: Int,
        topInsetPx: Int,
        maxScrollPx: Int,
    ): Int {
        val desired = contentTopPx + targetOffsetPx - topInsetPx.coerceAtLeast(0)
        return desired.coerceIn(0, maxScrollPx.coerceAtLeast(0))
    }

    private fun roundedRatioMilli(unitIndex: Int, totalUnits: Int): Int =
        ((unitIndex.toLong() * FRACTION_SCALE + totalUnits / 2L) / totalUnits).toInt()

    private fun roundedUnitIndex(fractionMilli: Int, totalUnits: Int): Int {
        val rounded = (fractionMilli.toLong() * totalUnits + FRACTION_SCALE / 2L) / FRACTION_SCALE
        return rounded.toInt().coerceIn(0, totalUnits - 1)
    }
}
