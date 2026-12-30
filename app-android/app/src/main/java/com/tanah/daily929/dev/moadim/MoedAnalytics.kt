package com.tanah.daily929.dev.moadim

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import com.tanah.daily929.dev.analytics.AnalyticsScreen
import com.tanah.daily929.dev.analytics.AnalyticsScreens
import com.tanah.daily929.dev.analytics.AnalyticsVisit
import com.tanah.daily929.dev.analytics.ArticlesListScope

/** Resolves the single logical report for a moed detail state; transient failures stay unconsumed for retry. */
internal fun moedAnalyticsReport(
    slug: String,
    moed: Moed?,
    loading: Boolean,
    failed: Boolean,
    articlesOpen: Boolean = false,
): Pair<String, AnalyticsScreen>? = when {
    moed != null && articlesOpen -> "moed-articles:${moed.id}" to AnalyticsScreens.forArticlesList(
        screenType = "ReaderArticles",
        scope = ArticlesListScope.MOED,
        scopeId = moed.id,
        scopeLabel = moed.name,
    )
    moed != null -> "moed:${moed.id}" to AnalyticsScreens.forMoed(moed.id, moed.name, moed.slug)
    !loading && !failed -> "missing:$slug" to AnalyticsScreens.forPage("MoedPage")
    else -> null
}

/** Reports the visible moed reading or article-panel state exactly once per logical state. */
@Composable
internal fun MoedDetailAnalytics(
    slug: String,
    moed: Moed?,
    loading: Boolean,
    failed: Boolean,
    articlesOpen: Boolean,
) {
    val analyticsVisit = remember(slug) { AnalyticsVisit<String>() }
    DisposableEffect(analyticsVisit) {
        analyticsVisit.begin()
        onDispose { analyticsVisit.end() }
    }
    val report = moedAnalyticsReport(slug, moed, loading, failed, articlesOpen)
    LaunchedEffect(analyticsVisit, report) {
        if (report != null) {
            analyticsVisit.report(report.first) { report.second }
        }
    }
}
