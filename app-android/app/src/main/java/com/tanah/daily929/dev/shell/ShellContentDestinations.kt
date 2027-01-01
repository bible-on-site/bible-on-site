package com.tanah.daily929.dev.shell

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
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
import com.tanah.daily929.dev.BuildConfig
import com.tanah.daily929.dev.articles.ui.ArticleDetailActions
import com.tanah.daily929.dev.articles.ui.ArticleDetailData
import com.tanah.daily929.dev.articles.ui.ArticleDetailScreen
import com.tanah.daily929.dev.articles.ui.ArticleListData
import com.tanah.daily929.dev.articles.ui.ArticleListScreen
import com.tanah.daily929.dev.articles.ui.AuthorsRefresh
import com.tanah.daily929.dev.articles.ui.AuthorsScreen
import com.tanah.daily929.dev.content.AndroidContentDatabaseFactory
import com.tanah.daily929.dev.content.BundledContentDatabaseContracts
import com.tanah.daily929.dev.masora.MasoraCommentary
import com.tanah.daily929.dev.masora.ui.MasoraReaderDependencies
import com.tanah.daily929.dev.masora.ui.MasoraReaderScreen
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.shell.calendar.LearningCalendarHost
import com.tanah.daily929.dev.shell.calendar.LearningCalendarScreen
import com.tanah.daily929.dev.shell.info.InfoScreen
import com.tanah.daily929.dev.shell.parasha.ParashaNavigation
import com.tanah.daily929.dev.shell.parasha.ParashaScreen
import com.tanah.daily929.dev.search.ui.SearchScreenHost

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
internal fun GlobalSearchDestination(state: ShellState, navigator: ShellNavigator, capsuleVisible: Boolean) {
    val environment = state.searchEnvironment ?: return
    Box(
        modifier = Modifier
            .fillMaxSize()
            .windowInsetsPadding(WindowInsets.safeDrawing)
            .padding(top = if (capsuleVisible) SEARCH_CAPSULE_CLEARANCE_DP.dp else SEARCH_TOP_CLEARANCE_DP.dp),
    ) {
        SearchScreenHost(
            environment = environment,
            catalog = state.catalog,
            navigator = navigator,
            onOpenPerushimDownload = {
                state.perushimDownloadRequested = true
                navigator.pushUser(ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.PREFERENCES))
            },
        )
    }
}

private const val SEARCH_CAPSULE_CLEARANCE_DP = 80
private const val SEARCH_TOP_CLEARANCE_DP = 20

@Composable
internal fun AuthorsDestination(state: ShellState, capsuleVisible: Boolean, windowMetrics: ShellWindowMetrics) {
    val feature = state.articleFeature ?: return
    AuthorsScreen(
        authors = state.starterSnapshot?.content?.authors,
        refresh = AuthorsRefresh(state.articleStarterLoading, feature::refresh),
        capsuleVisible = capsuleVisible,
        contentMaxWidthDp = ShellAdaptive.scaffoldContentMaxWidthDp(windowMetrics),
        onOpenAuthor = feature::openAuthor,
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
            route,
            ArticleListData(state.starterSnapshot?.content, state.articleStarterLoading, emptyList()),
            feature.listActions(navigator::pop), modifier,
        )
        is ShellRoute.ArticleDetail -> {
            val scale = remember(state.preferenceVersion) { state.preferences?.articleFontFactor?.toFloat() ?: 1f }
            ArticleDetailScreen(
                route,
                ArticleDetailData(
                    state.starterSnapshot?.content,
                    feature.articles,
                    perekSource = { state.catalog?.perekSource(it) },
                    lessonsVolume = state.preferences?.lessonsVolume?.toFloat() ?: 1f,
                ),
                scale,
                ArticleDetailActions(
                    back = navigator::pop,
                    openAuthor = feature::openAuthor,
                    openLink = { feature.openLink(context, it) },
                ),
                modifier,
            )
        }
        else -> Unit
    }
}

@Composable
internal fun LearningCalendarDestinationContent(
    state: ShellState,
    capsuleVisible: Boolean,
    windowMetrics: ShellWindowMetrics,
    navigator: ShellNavigator,
) {
    // Remembered so the exiting screen keeps its view while the holder is replaced.
    val calendar = remember { state.learningCalendar }
    LearningCalendarScreen(
        calendar = calendar,
        schedule = state.schedule,
        catalog = state.catalog,
        host = LearningCalendarHost(
            capsuleVisible = capsuleVisible,
            contentMaxWidthDp = ShellAdaptive.scaffoldContentMaxWidthDp(windowMetrics),
            onOpenPerek = { perekId ->
                navigator.pushUser(
                    ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.CALENDAR, perekId = perekId),
                )
            },
        ),
    )
}

@Composable
internal fun MasoraDestinationContent(
    state: ShellState,
    capsuleVisible: Boolean,
) {
    val context = LocalContext.current
    val database = remember(context) {
        AndroidContentDatabaseFactory.create(
            context,
            BundledContentDatabaseContracts.TANAH_VIEW,
            "${BuildConfig.VERSION_NAME}+${BuildConfig.VERSION_CODE}",
        )
    }
    val environment = state.perushimEnvironment
    val commentary = remember(environment) { MasoraCommentary(environment) }
    MasoraReaderScreen(
        database = database,
        dependencies = MasoraReaderDependencies(
            preferences = state.preferences,
            recitationEnvironment = state.recitationEnvironment,
            preferenceVersion = state.preferenceVersion,
            commentary = commentary,
            onLink = { state.articleFeature?.openLink(context, it) },
        ),
        capsuleVisible = capsuleVisible,
    )
}

@Composable
internal fun ParashaDestinationContent(
    parashaRoute: ShellRoute.ParashaReader?,
    state: ShellState,
    capsuleVisible: Boolean,
    windowMetrics: ShellWindowMetrics,
    navigator: ShellNavigator,
) {
    ParashaScreen(
        readerRoute = parashaRoute,
        state = state,
        capsuleVisible = capsuleVisible,
        windowMetrics = windowMetrics,
        navigation = ParashaNavigation(
            onSelectParasha = { unitId ->
                if (parashaRoute != null) {
                    navigator.pop()
                }
                navigator.pushUser(ShellRoute.ParashaReader(unitId))
            },
            onOpenPerek = { perekId ->
                navigator.pushUser(
                    ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.CALENDAR, perekId = perekId),
                )
            },
        ),
    )
}
