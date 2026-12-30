package com.tanah.daily929.dev.articles.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import com.tanah.daily929.dev.analytics.AnalyticsScreen
import com.tanah.daily929.dev.analytics.AnalyticsScreens
import com.tanah.daily929.dev.analytics.AnalyticsVisit
import com.tanah.daily929.dev.analytics.ArticlesListScope
import com.tanah.daily929.dev.navigation.ShellRoute

/** One visible resolution state of a standalone article-list visit. */
internal data class ArticleListAnalyticsKey(
    val route: ShellRoute.ArticleList,
    val resolution: String,
)

/** A resolved article-list analytics state and the exactly-once key representing that visible state. */
internal data class ArticleListAnalyticsReport(
    val key: ArticleListAnalyticsKey,
    val screen: AnalyticsScreen,
)

/** The resolved list identity inputs needed to construct one logical analytics report. */
private data class ArticleListAnalyticsScopeResolution(
    val keyResolution: String,
    val scope: ArticlesListScope,
    val scopeId: Int,
    val scopeLabel: String?,
)

/** Resolves delayed author metadata without consuming the visit for a transient snapshot failure. */
internal fun articleListAnalyticsReport(
    route: ShellRoute.ArticleList,
    data: ArticleListData,
    actions: ArticleListActions,
    authorName: String?,
    reader: Boolean,
): ArticleListAnalyticsReport? {
    val awaitingAuthor = (route.authorId ?: 0) > 0 && authorName == null && (data.snapshot == null || data.loading)
    if (reader || awaitingAuthor) return null
    val resolution = articleListAnalyticsScopeResolution(route, authorName, actions.source)
    return ArticleListAnalyticsReport(
        key = ArticleListAnalyticsKey(route, resolution.keyResolution),
        screen = AnalyticsScreens.forArticlesList(
            screenType = "ArticlesPage",
            scope = resolution.scope,
            scopeId = resolution.scopeId,
            scopeLabel = resolution.scopeLabel,
        ),
    )
}

private fun articleListAnalyticsScopeResolution(
    route: ShellRoute.ArticleList,
    authorName: String?,
    source: (Int) -> String?,
): ArticleListAnalyticsScopeResolution {
    val authorId = route.authorId ?: 0
    val perekId = route.perekId ?: 0
    return when {
        authorId > 0 -> ArticleListAnalyticsScopeResolution(
            keyResolution = authorName?.let { "author:$it" } ?: "author-missing:$authorId",
            scope = ArticlesListScope.AUTHOR,
            scopeId = authorId,
            scopeLabel = authorName,
        )
        perekId > 0 -> {
            val perekSource = source(perekId)
            ArticleListAnalyticsScopeResolution(
                keyResolution = perekSource?.let { "perek:$it" } ?: "perek-missing:$perekId",
                scope = ArticlesListScope.PEREK,
                scopeId = perekId,
                scopeLabel = perekSource,
            )
        }
        else -> ArticleListAnalyticsScopeResolution("all", ArticlesListScope.ALL, 0, null)
    }
}

/** Reports standalone article lists; the in-reader panel is reported by the reader analytics state machine. */
@Composable
internal fun ArticleListAnalytics(
    route: ShellRoute.ArticleList,
    data: ArticleListData,
    actions: ArticleListActions,
    authorName: String?,
    reader: Boolean,
) {
    val analyticsVisit = remember(route) { AnalyticsVisit<ArticleListAnalyticsKey>() }
    DisposableEffect(analyticsVisit) {
        analyticsVisit.begin()
        onDispose { analyticsVisit.end() }
    }
    val analyticsReport = articleListAnalyticsReport(route, data, actions, authorName, reader)
    LaunchedEffect(analyticsVisit, analyticsReport) {
        analyticsReport?.let { report ->
            analyticsVisit.report(report.key) { report.screen }
        }
    }
}
