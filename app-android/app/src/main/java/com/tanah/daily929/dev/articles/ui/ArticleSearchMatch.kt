package com.tanah.daily929.dev.articles.ui

import com.tanah.daily929.dev.search.SearchMatch
import com.tanah.daily929.dev.search.SearchText

internal data class ArticleSearchMatch(val start: Int, val endExclusive: Int)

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
