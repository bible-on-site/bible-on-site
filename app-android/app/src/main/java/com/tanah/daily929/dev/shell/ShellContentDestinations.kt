package com.tanah.daily929.dev.shell

import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.articles.ui.ArticleDetailActions
import com.tanah.daily929.dev.articles.ui.ArticleDetailScreen
import com.tanah.daily929.dev.articles.ui.ArticleListScreen
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.shell.info.InfoScreen

@Composable
internal fun InfoDestinationContent(
    destination: ShellRoute.ScaffoldDestination,
    capsuleVisible: Boolean,
    windowMetrics: ShellWindowMetrics,
    navigator: ShellNavigator,
) {
    InfoScreen(
        destination = destination,
        capsuleVisible = capsuleVisible,
        windowMetrics = windowMetrics,
        onContact = {
            navigator.pushUser(ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.CONTACT))
        },
    )
}

@Composable
internal fun ArticleDestination(
    route: ShellRoute,
    state: ShellState,
    navigator: ShellNavigator,
    capsuleVisible: Boolean,
) {
    val feature = state.articleFeature ?: return
    val context = LocalContext.current
    val safeInsets = if (route is ShellRoute.ArticleDetail) {
        WindowInsets.safeDrawing.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal)
    } else {
        WindowInsets.safeDrawing
    }
    val modifier = Modifier.windowInsetsPadding(safeInsets)
        .padding(bottom = if (capsuleVisible) 56.dp else 0.dp)
    when (route) {
        is ShellRoute.ArticleList -> ArticleListScreen(
            route, state.starterSnapshot?.content, state.articleStarterLoading, emptyList(),
            feature.listActions(navigator::pop), modifier,
        )
        is ShellRoute.ArticleDetail -> {
            val scale = remember(state.preferenceVersion) { state.preferences?.articleFontFactor?.toFloat() ?: 1f }
            ArticleDetailScreen(
                route, state.starterSnapshot?.content, feature.articles, scale,
                ArticleDetailActions(navigator::pop, feature::openAuthor) { feature.openLink(context, it) }, modifier,
            )
        }
        else -> Unit
    }
}
