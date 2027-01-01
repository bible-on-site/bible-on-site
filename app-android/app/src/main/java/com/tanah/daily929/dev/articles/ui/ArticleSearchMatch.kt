package com.tanah.daily929.dev.articles.ui

import com.tanah.daily929.dev.search.SearchMatch
import com.tanah.daily929.dev.search.SearchMatchSpan
import com.tanah.daily929.dev.search.SearchText

internal data class ArticleSearchMatch(val start: Int, val endExclusive: Int)

/** A search hit projected onto one rendered article text segment. */
internal data class ArticleSegmentSearchMatch(val segment: Int, val start: Int, val endExclusive: Int)

/**
 * Resolves an article hit against separately rendered text segments in the
 * reference contract: the excerpt owns the occurrence in their joined
 * normalized text, then the winning normalized span is clipped and projected
 * back onto the raw text of its owning segment.
 */
internal fun articleSegmentSearchMatch(
    renderedSegments: List<CharSequence>,
    excerpt: String?,
    phrase: String?,
): ArticleSegmentSearchMatch? {
    val rendered = renderedSegments.map(CharSequence::toString)
    val normalizedSegments = rendered.map(SearchText::normalize)
    val joinedNormalized = SearchText.normalize(rendered.joinToString(" "))
    val global = SearchMatch.locateByExcerptNormalized(joinedNormalized, excerpt, phrase) ?: return null
    var searchFrom = 0
    var result: ArticleSegmentSearchMatch? = null
    var index = 0
    while (result == null && index < normalizedSegments.size) {
        val normalizedSegment = normalizedSegments[index]
        if (normalizedSegment.isNotEmpty()) {
            val position = joinedNormalized.indexOf(normalizedSegment, searchFrom)
            if (position >= 0) {
                if (global.start < position + normalizedSegment.length) {
                    val local = maxOf(0, global.start - position)
                    val span = SearchMatchSpan(local, minOf(global.length, normalizedSegment.length - local))
                    val (start, end) = SearchMatch.toRawRange(rendered[index], span)
                    result = ArticleSegmentSearchMatch(index, start, end)
                } else {
                    searchFrom = position + normalizedSegment.length
                }
            }
        }
        index += 1
    }
    return result
}

internal fun articleSearchMatch(
    rendered: String,
    excerpt: String?,
    phrase: String?,
): ArticleSearchMatch? {
    val span = SearchMatch.locateByExcerptNormalized(SearchText.normalize(rendered), excerpt, phrase)
        ?: return null
    val (start, end) = SearchMatch.toRawRange(rendered, span)
    return ArticleSearchMatch(start, end)
}
