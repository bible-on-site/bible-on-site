package com.tanah.daily929.dev.reader.ui

/**
 * Pure geometry of the verified search-match landing — the exact reference
 * primitives, independent of Android view measurement so host tests pin the
 * edge cases (bottom-dock overlap, very long matches, impossible alignment).
 */
internal object SearchMatchLandingMath {
    /** Target gap in dips between the readable viewport top and a landed match line. */
    const val MATCH_TOP_MARGIN_DP = 96f

    /** Positions the start of a pasuk row below overlay chrome, accepting end-of-list visibility. */
    fun pasukAlignmentDelta(
        rowTop: Float,
        targetTop: Float,
        viewportBottom: Float,
        canScrollDown: Boolean,
    ): Float {
        val delta = rowTop - targetTop
        val aligned = kotlin.math.abs(delta) <= 1f
        val readableAtContentEnd = delta > 0 && rowTop < viewportBottom && !canScrollDown
        return if (aligned || readableAtContentEnd) {
            0f
        } else {
            delta
        }
    }

    /**
     * Bottom edge used for fit/target measurement. With bottom-dock overlap
     * the whole multi-line match must fit; without it the reference measures
     * only the match top as a one-pixel point.
     */
    fun measuredMatchBottom(
        matchTop: Float,
        matchBottom: Float,
        dockOverlaps: Boolean,
        alignmentTolerance: Float,
    ): Float = if (dockOverlaps) matchBottom else matchTop + alignmentTolerance

    /** Whether the name header and the match can share the viewport once the header lands at the margin. */
    fun nameAndMatchFit(gap: Float, top: Float, bottom: Float, margin: Float): Boolean =
        gap <= bottom - top - margin

    /** Whether the match line is readable inside the viewport, including a very long match's readable head. */
    fun matchIsReadable(
        matchTop: Float,
        matchBottom: Float,
        top: Float,
        bottom: Float,
        alignmentTolerance: Float,
    ): Boolean = matchTop >= top && matchTop <= bottom &&
        (matchBottom <= bottom || (matchBottom - matchTop > bottom - top && matchTop <= top + alignmentTolerance))

    /** The match target inside the viewport, clamped upward when a bottom dock leaves little room. */
    fun matchTargetTop(
        matchHeight: Float,
        top: Float,
        bottom: Float,
        margin: Float,
        alignmentTolerance: Float,
    ): Float = (bottom - matchHeight - alignmentTolerance).coerceIn(top, top + margin)
}
