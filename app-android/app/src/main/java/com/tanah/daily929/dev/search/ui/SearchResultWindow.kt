package com.tanah.daily929.dev.search.ui

import com.tanah.daily929.dev.search.SearchPipelineCore

internal class SearchResultWindow private constructor(private val pageSize: Int, val size: Int) {
    fun hasMore(available: Int): Boolean = size < available && size < SearchPipelineCore.MAX_RESULTS_LIMIT

    fun grow(available: Int): SearchResultWindow = if (hasMore(available)) {
        SearchResultWindow(pageSize, (size + pageSize).coerceAtMost(SearchPipelineCore.MAX_RESULTS_LIMIT))
    } else {
        this
    }

    companion object {
        fun start(limit: Int, visibleCount: Int = limit): SearchResultWindow {
            val pageSize = limit.coerceIn(1, SearchPipelineCore.MAX_RESULTS_LIMIT)
            return SearchResultWindow(pageSize, visibleCount.coerceIn(pageSize, SearchPipelineCore.MAX_RESULTS_LIMIT))
        }
    }
}
