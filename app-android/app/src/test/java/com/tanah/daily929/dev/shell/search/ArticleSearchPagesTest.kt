package com.tanah.daily929.dev.shell.search

import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.network.ReaderReadingMetric
import com.tanah.daily929.dev.network.SearchArticlesOperation
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

internal class ArticleSearchPagesTest {
    @Test
    fun `keeps screen order and replaces duplicate article metadata by canonical id`() {
        val screen = GlobalSearchHit("מסך", "", ShellRoute.Home)
        val local = GlobalSearchHit("ישן", LOCAL_EXCERPT, ShellRoute.ArticleDetail(12, 1))
        val remote = hit(12)
        val other = hit(13, excerpt = "", readingMetric = null)

        val hits = mergeArticleSearchHits(
            listOf(screen, local, local), listOf(remote, remote.copy(excerpt = "duplicate"), other), "  אור ",
        )

        assertEquals(listOf("מסך", "מאמר 12", "מאמר 13"), hits.map { it.title })
        assertEquals(remote.excerpt, hits[1].subtitle)
        assertEquals(remote.readingMetric, hits[1].readingMetric)
        assertEquals(ArticleSearchMatch(remote.score, remote.semanticScore, remote.lexicalScore), hits[1].articleMatch)
        assertEquals(ShellRoute.ArticleDetail(12, 7, remote.excerpt, "אור"), hits[1].route)
        assertEquals(other.authorName, hits[2].subtitle)
        assertEquals(ShellRoute.ArticleDetail(13, 7, searchPhrase = "אור"), hits[2].route)
        assertNull(hits[2].readingMetric)
    }

    @Test
    fun `keeps the local reading metric when the remote hit has no metric`() {
        val local = GlobalSearchHit("ישן", LOCAL_EXCERPT, ShellRoute.ArticleDetail(12, 1), METRIC)
        val remote = hit(12, readingMetric = null)
        assertEquals(METRIC, mergeArticleSearchHits(listOf(local), listOf(remote), "אור").single().readingMetric)
    }

    @Test
    fun `keeps local hits during a pending request and after a remote failure`() {
        val local = listOf(GlobalSearchHit("ישן", LOCAL_EXCERPT, ShellRoute.ArticleDetail(12, 1)))
        val pending = ArticleSearchPages.start("אור", enabled = true)
        assertEquals(local, mergeArticleSearchHits(local, pending.hits, "אור"))

        val offline = pending.complete(checkNotNull(pending.pending), null)
        assertEquals(local, mergeArticleSearchHits(local, offline.hits, "אור"))
        assertTrue(offline.failed)
        assertTrue(offline.canLoadMore)

        val disabled = ArticleSearchPages.start("אור", enabled = false)
        assertNull(disabled.pending)
        assertFalse(disabled.canLoadMore)
    }

    @Test
    fun `only starts remote search within the API character limit`() {
        val longestValid = "א".repeat(255) + "😀"
        assertEquals(0, ArticleSearchPages.start(longestValid, enabled = true).pending?.offset)

        val overLimit = ArticleSearchPages.start(longestValid + "א", enabled = true)
        assertNull(overLimit.pending)
        assertNull(overLimit.status)
        assertFalse(overLimit.canLoadMore)
    }

    @Test
    fun `ignores old results even when the replacement request uses the same offset`() {
        val old = ArticleSearchPages.start("אור", enabled = true)
        val replacement = ArticleSearchPages.start("חושך", enabled = true)
        val oldRequest = checkNotNull(old.pending)
        val newRequest = checkNotNull(replacement.pending)
        assertEquals(oldRequest.offset, newRequest.offset)
        assertSame(replacement, replacement.complete(oldRequest, SearchArticlesOperation.Page(1, listOf(hit(12)))))

        val ready = replacement.complete(newRequest, SearchArticlesOperation.Page(1, listOf(hit(13))))
        assertEquals(listOf(13), ready.hits.map { it.articleId })
        assertSame(ready, ready.complete(oldRequest, null))
        assertFalse(ready.canLoadMore)
    }

    @Test
    fun `advances by requested page size despite duplicate or missing hydrated rows and retries the same page`() {
        val pending = ArticleSearchPages.start("אור", enabled = true)
        val more = pending.complete(checkNotNull(pending.pending), SearchArticlesOperation.Page(11, listOf(hit(12))))
        assertTrue(more.canLoadMore)
        val second = more.loadMore()
        val request = checkNotNull(second.pending)
        assertEquals(ArticleSearchPages.PAGE_SIZE, request.offset)
        assertFalse(second.canLoadMore)
        assertSame(second, second.loadMore())

        val failed = second.complete(request, null)
        assertEquals(more.hits, failed.hits)
        val retry = failed.loadMore()
        val retryRequest = checkNotNull(retry.pending)
        assertEquals(request.offset, retryRequest.offset)
        val page = SearchArticlesOperation.Page(11, listOf(hit(12, "late duplicate"), hit(13)))
        assertSame(retry, retry.complete(request, page))
        val done = retry.complete(retryRequest, page)
        assertEquals(listOf(hit(12), hit(13)), done.hits)
        assertFalse(done.canLoadMore)
    }

    @Test
    fun `restores the requested limit at offset zero and continues after the restored window`() {
        val query = "אור"
        val first = ArticleSearchPages.start(query, enabled = true)
        val second = first.complete(checkNotNull(first.pending), SearchArticlesOperation.Page(35, listOf(hit(12))))
            .loadMore()
        val depth = checkNotNull(second.pending).requestedThrough
        val restored = ArticleSearchPages.start(query, enabled = true, requestedLimit = depth)
        val request = checkNotNull(restored.pending)
        assertEquals(0, request.offset)
        assertEquals(20, request.limit)

        val retry = restored.complete(request, null).loadMore()
        val retryRequest = checkNotNull(retry.pending)
        assertEquals(request.limit, retryRequest.limit)
        val hits = listOf(hit(12), hit(13))
        val ready = retry.complete(retryRequest, SearchArticlesOperation.Page(35, hits))
        assertEquals(hits, ready.hits)
        assertEquals(20, ready.loadMore().pending?.offset)
        assertEquals(10, ready.loadMore().pending?.limit)
    }

    @Test
    fun `stops at the client limit and on a successful empty search`() {
        var pages = ArticleSearchPages.start("אור", enabled = true)
        for (offset in 0 until 50 step ArticleSearchPages.PAGE_SIZE) {
            val request = checkNotNull(pages.pending)
            assertEquals(offset, request.offset)
            pages = pages.complete(request, SearchArticlesOperation.Page(51, emptyList())).loadMore()
        }
        assertFalse(pages.canLoadMore)
        assertNull(pages.pending)

        val first = ArticleSearchPages.start("אור", enabled = true)
        val empty = first.complete(checkNotNull(first.pending), SearchArticlesOperation.Page(0, emptyList()))
        assertTrue(empty.hits.isEmpty())
        assertFalse(empty.failed)
        assertFalse(empty.canLoadMore)
    }

    private fun hit(id: Int, excerpt: String = "ציטוט", readingMetric: ReaderReadingMetric? = METRIC) =
        SearchArticlesOperation.Hit(id, 7, "מאמר $id", "הרב", "בראשית ז", excerpt, 0.5, 0.6, 0.3, readingMetric)

    private companion object {
        const val LOCAL_EXCERPT = "תקציר מקומי"
        val METRIC = ReaderReadingMetric(360, 120, 180, 1, "abc")
    }
}
