package com.tanah.daily929.dev.reader.progress

/** One counted progress unit — the persisted word-position attribution of a pasuk or block. */
class ReadingProgressUnit(
    /** The unit key — pasuk units key the 1-based pasuk number. */
    val key: String,

    /** The counted words of this unit. */
    val wordCount: Int,

    /** Words up to and including this unit. */
    val cumulativeWords: Int,
)

/**
 * Word-weighted reading-position progress over persisted unit metrics
 * (issue #2607) — the exact port of the reference `ReadingProgressEngine`
 * the website shares. The perek axis anchors on display items; units before
 * the anchor contribute their stored words, the anchor unit contributes a
 * partial share. `contentEndVisible` means everything readable is already in
 * view. Back-scrolling lowers the value: this is the current reading
 * position, never a completion record.
 */
object ReadingProgressEngine {

    /**
     * Fraction (0–1) of the counted words read at the anchor. Unknown totals
     * or empty units return 0 so the indicator hides rather than inventing
     * percentages. [insideUnitFraction] is the share of the anchor unit's own
     * words already passed — call sites that know only the item index pass 0.
     */
    fun fraction(
        units: List<ReadingProgressUnit>,
        totalWords: Int?,
        anchorUnitIndex: Int,
        insideUnitFraction: Double,
        contentEndVisible: Boolean,
    ): Double {
        if (units.isEmpty() || totalWords == null || totalWords <= 0) {
            return 0.0
        }
        return if (contentEndVisible) {
            1.0
        } else {
            val idx = anchorUnitIndex.coerceIn(0, units.size - 1)
            val unit = units[idx]
            val wordsBefore = unit.cumulativeWords - unit.wordCount
            val passed = wordsBefore + insideUnitFraction.coerceIn(0.0, 1.0) * unit.wordCount
            (passed / totalWords.toDouble()).coerceIn(0.0, 1.0)
        }
    }

    /** Index of the pasuk-numbered unit, or -1 — pasuk units key "N". */
    fun indexOfPasuk(units: List<ReadingProgressUnit>, pasukNum: Int): Int {
        val key = pasukNum.toString()
        for (i in units.indices) {
            if (units[i].key == key) {
                return i
            }
        }
        return -1
    }
}
