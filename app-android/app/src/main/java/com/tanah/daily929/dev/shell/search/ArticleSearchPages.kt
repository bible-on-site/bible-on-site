package com.tanah.daily929.dev.shell.search

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import com.tanah.daily929.dev.network.GraphQLOperationException
import com.tanah.daily929.dev.network.ReaderGraphQLService
import com.tanah.daily929.dev.network.SearchArticlesOperation
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

@ConsistentCopyVisibility
internal data class ArticleSearchPages private constructor(
    val hits: List<SearchArticlesOperation.Hit>,
    val pending: Request?,
    private val nextRequest: Request?,
    val failed: Boolean,
) {
    val canLoadMore: Boolean get() = pending == null && nextRequest != null

    val status: String?
        get() = when {
            pending != null -> "מחפש בתוכן המאמרים..."
            failed -> "חיפוש בתוכן המאמרים אינו זמין כרגע"
            else -> null
        }

    fun loadMore(): ArticleSearchPages = if (pending == null && nextRequest != null) {
        copy(pending = Request(nextRequest.offset, nextRequest.limit), failed = false)
    } else {
        this
    }

    fun complete(request: Request, page: SearchArticlesOperation.Page?): ArticleSearchPages {
        if (request !== pending) return this
        return if (page == null) {
            copy(pending = null, failed = true)
        } else {
            // Offset advances by the requested limit: hydration can omit indexed rows.
            val followingOffset = request.requestedThrough
            copy(
                hits = (hits + page.hits).distinctBy { it.articleId },
                pending = null,
                nextRequest = followingOffset.takeIf { it < page.total && it < MAX_RESULTS }?.let { Request(it) },
            )
        }
    }

    class Request(val offset: Int, val limit: Int = PAGE_SIZE) {
        val requestedThrough: Int get() = offset + limit
    }

    companion object {
        const val PAGE_SIZE = 10
        private const val MAX_RESULTS = 50

        fun start(query: String, enabled: Boolean, requestedLimit: Int = PAGE_SIZE): ArticleSearchPages {
            val active = enabled && query.codePointCount(0, query.length) in 1..MAX_QUERY_CODE_POINTS
            val request = if (active) Request(0, requestedLimit.coerceIn(PAGE_SIZE, MAX_RESULTS)) else null
            return ArticleSearchPages(
                hits = emptyList(),
                pending = request,
                nextRequest = request,
                failed = false,
            )
        }
    }
}

@Composable
internal fun rememberArticleSearch(
    service: ReaderGraphQLService,
    phrase: String,
    enabled: Boolean,
): Pair<ArticleSearchPages, () -> Unit> {
    val query = phrase.trim()
    var requestedLimit by rememberSaveable(query, enabled) { mutableIntStateOf(ArticleSearchPages.PAGE_SIZE) }
    var pages by remember(service, query, enabled) {
        mutableStateOf(ArticleSearchPages.start(query, enabled, requestedLimit))
    }
    val request = pages.pending
    if (request != null) {
        LaunchedEffect(request) {
            if (request.offset == 0) delay(ARTICLE_DEBOUNCE_MS)
            val page = withContext(Dispatchers.IO) { loadArticlePage(service, query, request) }
            pages = pages.complete(request, page)
        }
    }
    return pages to {
        if (pages.canLoadMore) {
            pages = pages.loadMore()
            requestedLimit = checkNotNull(pages.pending).requestedThrough
        }
    }
}

private fun loadArticlePage(
    service: ReaderGraphQLService,
    query: String,
    request: ArticleSearchPages.Request,
): SearchArticlesOperation.Page? =
    try {
        service.searchArticles(query, request.limit, request.offset)
    } catch (_: IOException) {
        null
    } catch (_: GraphQLOperationException) {
        null
    }

private const val ARTICLE_DEBOUNCE_MS = 250L
private const val MAX_QUERY_CODE_POINTS = 256
