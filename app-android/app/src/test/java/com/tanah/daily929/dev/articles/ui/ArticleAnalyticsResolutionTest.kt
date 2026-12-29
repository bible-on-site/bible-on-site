package com.tanah.daily929.dev.articles.ui

import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.network.ArticleByIdOperation.ArticleDetail
import com.tanah.daily929.dev.network.GetStarterOperation
import com.tanah.daily929.dev.network.ReaderAuthor
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Delayed-resolution and retry exactly-once coverage for article analytics descriptors. */
class ArticleAnalyticsResolutionTest {
    /**
     * Article detail does not consume transient loading/failure states; only
     * terminal absence uses the route fallback.
     */
    @Test
    fun `article detail transient failure does not consume canonical resolution`() {
        val route = ShellRoute.ArticleDetail(perekId = 330, articleId = 77)

        assertNull(articleDetailAnalyticsReport(route, detail = null, missing = false, perekSource = ::perekSource))
        val missingReport = articleDetailAnalyticsReport(
            route,
            detail = null,
            missing = true,
            perekSource = ::perekSource,
        )
        val canonicalReport = articleDetailAnalyticsReport(
            route,
            detail = articleDetail(id = 77, perekId = 331),
            missing = false,
            perekSource = ::perekSource,
        )

        assertEquals("ArticleDetailPage", missingReport?.screen?.screenClass)
        assertFalse(missingReport?.key?.resolved ?: error("missing terminal fallback report"))
        assertEquals("/929/331/77", canonicalReport?.screen?.screenClass)
        assertTrue(canonicalReport?.key?.resolved ?: error("missing canonical report"))
        assertNotEquals(missingReport.key, canonicalReport.key)
    }

    /** Loaded article identity wins over the route's claimed perek; a mismatched payload cannot fabricate it. */
    @Test
    fun `article detail loaded identity wins and mismatched detail uses family fallback`() {
        val route = ShellRoute.ArticleDetail(perekId = 330, articleId = 77)
        val canonical = articleDetailAnalyticsReport(
            route,
            detail = articleDetail(id = 77, perekId = 331),
            missing = false,
            perekSource = ::perekSource,
        )
        val mismatched = articleDetailAnalyticsReport(
            route,
            detail = articleDetail(id = 78, perekId = 331),
            missing = false,
            perekSource = ::perekSource,
        )

        assertEquals("/929/331/77", canonical?.screen?.screenClass)
        assertEquals("שמואל א לא", canonical?.screen?.parameters?.get("perek_source"))
        assertEquals("ArticleDetailPage", mismatched?.screen?.screenClass)
        assertNull(mismatched?.screen?.parameters?.get("perek_id"))
        assertNull(mismatched?.screen?.parameters?.get("perek_source"))
    }

    /** An author-scoped list does not consume transient snapshot loading/failure states before canonical metadata. */
    @Test
    fun `author article list transient failure does not consume canonical author path`() {
        val route = ShellRoute.ArticleList(authorId = 7)
        val loading = ArticleListData(snapshot = null, loading = true, dates = emptyList())
        val failed = ArticleListData(snapshot = null, loading = false, dates = emptyList())
        val loaded = ArticleListData(snapshot = starterSnapshot(), loading = false, dates = emptyList())

        assertNull(articleListAnalyticsReport(route, loading, listActions(), authorName = null, reader = false))
        assertNull(articleListAnalyticsReport(route, failed, listActions(), authorName = null, reader = false))
        val canonicalReport = articleListAnalyticsReport(
            route,
            loaded,
            listActions(),
            authorName = "רבי עקיבא",
            reader = false,
        )

        assertEquals(
            "/929/authors/%D7%A8%D7%91%D7%99%20%D7%A2%D7%A7%D7%99%D7%91%D7%90",
            canonicalReport?.screen?.screenClass,
        )
    }

    /** A stale cached snapshot does not consume an author visit while its terminal refresh is still loading. */
    @Test
    fun `author missing from refreshing cached snapshot stays unconsumed`() {
        val route = ShellRoute.ArticleList(authorId = 7)
        val refreshing = ArticleListData(
            snapshot = starterSnapshot(authors = emptyList()),
            loading = true,
            dates = emptyList(),
        )

        assertNull(articleListAnalyticsReport(route, refreshing, listActions(), authorName = null, reader = false))
    }

    /** A snapshot that terminal-resolves without the author still produces the safe app-family fallback. */
    @Test
    fun `author missing from loaded snapshot uses app family fallback`() {
        val route = ShellRoute.ArticleList(authorId = 7)
        val data = ArticleListData(
            snapshot = starterSnapshot(authors = emptyList()),
            loading = false,
            dates = emptyList(),
        )

        val report = articleListAnalyticsReport(route, data, listActions(), authorName = null, reader = false)

        assertEquals("ArticlesPage", report?.screen?.screenClass)
        assertEquals("author-missing:7", report?.key?.resolution)
    }

    /** The in-reader articles panel never uses the standalone list reporter. */
    @Test
    fun `reader article panel is suppressed from standalone reporting`() {
        val report = articleListAnalyticsReport(
            ShellRoute.ArticleList(perekId = 12),
            ArticleListData(snapshot = starterSnapshot(), loading = false, dates = emptyList()),
            listActions(),
            authorName = null,
            reader = true,
        )

        assertNull(report)
    }

    private fun listActions() = ArticleListActions(
        back = {},
        retry = {},
        openAuthor = {},
        openDetail = {},
        source = ::perekSource,
    )

    private fun starterSnapshot(
        authors: List<ReaderAuthor> = listOf(ReaderAuthor(id = 7, articlesCount = 1, details = "", name = "רבי עקיבא")),
    ) = GetStarterOperation.StarterSnapshot(
        revision = null,
        authors = authors,
        articles = emptyList(),
        perekArticlesCounters = emptyList(),
        articleHebrewDateOverrides = emptyList(),
        perekIllustrations = emptyList(),
    )

    private fun articleDetail(id: Int, perekId: Int) = ArticleDetail(
        id = id,
        perekId = perekId,
        authorId = 7,
        abstract = null,
        articleContent = null,
        name = "כותרת המאמר",
        priority = 0,
        readingMetric = null,
        progressUnits = emptyList(),
    )

    private fun perekSource(perekId: Int): String? = when (perekId) {
        330 -> "מלכים ב כא"
        331 -> "שמואל א לא"
        else -> null
    }
}
