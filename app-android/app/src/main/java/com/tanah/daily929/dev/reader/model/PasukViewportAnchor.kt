package com.tanah.daily929.dev.reader.model

/**
 * The canonical reading position inside one pasuk.
 *
 * [intraPasukFractionMilli] is a thousandth of the pasuk's rendered canonical
 * progression, never a pixel offset. Pasuk-row mode measures characters of the
 * rendered scripture copies; תיקון קוראים measures scripture words. Treating
 * repeated שניים מקרא copies as one concatenated logical pasuk keeps the copy
 * the user was reading addressable without adding a second restoration token.
 * Null means an explicit whole-pasuk landing whose target is the pasuk start.
 */
data class PasukViewportAnchor(
    val pasukNum: Int,
    val intraPasukFractionMilli: Int? = null,
) {
    init {
        require(pasukNum > 0) { "Pasuk anchors are 1-based positive pasuk numbers" }
        require(
            intraPasukFractionMilli == null ||
                intraPasukFractionMilli in 0 until PasukAnchorProgression.FRACTION_SCALE,
        ) { "Intra-pasuk fractions use the half-open range 0..<1000" }
    }
}

/** Pure progression and viewport math shared by row-mode and tikkun-flow anchor measurement. */
internal object PasukAnchorProgression {
    const val FRACTION_SCALE = 1000

    /** One located canonical unit inside the concatenated rendered copies of a pasuk. */
    data class Location(
        val occurrenceIndex: Int,
        val unitIndex: Int,
    )

    /**
     * Measures [unitIndex] of [occurrenceIndex] as a thousandth of all positive-length
     * rendered copies in [occurrenceUnitCounts]. Out-of-range input clamps to the
     * nearest real unit so layout probes can never corrupt the durable anchor.
     */
    fun measuredFractionMilli(
        occurrenceIndex: Int,
        unitIndex: Int,
        occurrenceUnitCounts: List<Int>,
    ): Int {
        val totalUnits = totalUnits(occurrenceUnitCounts)
        if (totalUnits <= 0) return 0
        val boundedOccurrence = occurrenceIndex.coerceIn(0, occurrenceUnitCounts.lastIndex)
        val occurrenceUnits = occurrenceUnitCounts.getOrElse(boundedOccurrence) { 0 }
        val boundedUnit = if (occurrenceUnits > 0) {
            unitIndex.coerceIn(0, occurrenceUnits - 1)
        } else {
            0
        }
        val priorUnits = occurrenceUnitCounts
            .take(boundedOccurrence)
            .sumOf { it.coerceAtLeast(0) }
        val logicalUnit = (priorUnits + boundedUnit).coerceIn(0, totalUnits - 1)
        return roundedRatioMilli(logicalUnit, totalUnits).coerceIn(0, FRACTION_SCALE - 1)
    }

    /**
     * Locates the canonical unit represented by [fractionMilli]. Empty or zero-length
     * input has no restorable unit and returns null; corrupt proportions clamp to an edge.
     */
    fun locate(fractionMilli: Int, occurrenceUnitCounts: List<Int>): Location? {
        val totalUnits = totalUnits(occurrenceUnitCounts)
        return if (totalUnits <= 0) {
            null
        } else {
            val boundedFraction = fractionMilli.coerceIn(0, FRACTION_SCALE - 1)
            var remaining = roundedUnitIndex(boundedFraction, totalUnits)
            var located: Location? = null
            var lastUsable: Location? = null
            for ((occurrenceIndex, unitCount) in occurrenceUnitCounts.withIndex()) {
                if (unitCount > 0) {
                    lastUsable = Location(occurrenceIndex, unitCount - 1)
                    if (located == null && remaining < unitCount) {
                        located = Location(occurrenceIndex, remaining)
                    } else if (located == null) {
                        remaining -= unitCount
                    }
                }
            }
            located ?: lastUsable
        }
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

    private fun totalUnits(occurrenceUnitCounts: List<Int>): Int =
        occurrenceUnitCounts.sumOf { it.coerceAtLeast(0) }

    private fun roundedRatioMilli(unitIndex: Int, totalUnits: Int): Int =
        ((unitIndex.toLong() * FRACTION_SCALE + totalUnits / 2L) / totalUnits).toInt()

    private fun roundedUnitIndex(fractionMilli: Int, totalUnits: Int): Int {
        val rounded = (fractionMilli.toLong() * totalUnits + FRACTION_SCALE / 2L) / FRACTION_SCALE
        return rounded.toInt().coerceIn(0, totalUnits - 1)
    }
}
