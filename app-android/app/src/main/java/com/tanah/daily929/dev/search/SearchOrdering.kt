package com.tanah.daily929.dev.search

/** Result ordering preference — relevance vs canonical source order. */
enum class SearchSort {
    /** Relevance ordering (BM25-ish score, best first). */
    RELEVANCE,

    /** Generation ordering — commentator era, then canonical source order. */
    GENERATION,
}

/**
 * The ordering payload one search execution carries: the preference plus the
 * commentator-era mapping (catalog priority per perush id, the generation
 * proxy the reference reads as the catalog's year ordering).
 */
class SearchOrdering(
    /** The active preference. */
    val sort: SearchSort,
    /** Catalog priority per perush id — smaller is the earlier generation. */
    val commentaryYears: Map<Int, Int>,
) {
    /** Era key of one perush id — verses (perush 0) precede every commentary. */
    fun yearFor(perushId: Int): Int = when {
        perushId == 0 -> Int.MIN_VALUE
        else -> commentaryYears[perushId] ?: Int.MAX_VALUE
    }
}
