package com.tanah.daily929.dev.shell

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.SaveableStateHolder
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.moadim.MoadimListScreen
import com.tanah.daily929.dev.moadim.MoadimRepository
import com.tanah.daily929.dev.navigation.BackNavigationPolicy
import com.tanah.daily929.dev.navigation.ExitConfirmationController
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.reader.text.DivineNameMaskingOptions
import com.tanah.daily929.dev.reader.text.divineNameMaskingOptions
import com.tanah.daily929.dev.shell.calendar.LearningCalendarState
import com.tanah.daily929.dev.shell.home.FeaturedCardUiState
import com.tanah.daily929.dev.shell.home.HomeScreen
import com.tanah.daily929.dev.shell.home.HomeScreenSnapshot
import com.tanah.daily929.dev.shell.home.HomeScreenCallbacks
import com.tanah.daily929.dev.shell.info.INFO_DESTINATIONS
import com.tanah.daily929.dev.shell.parasha.ParashaDestinationInput
import com.tanah.daily929.dev.shell.preferences.PreferencesHost
import com.tanah.daily929.dev.shell.preferences.PreferencesScreen
import com.tanah.daily929.dev.tanahpedia.TanahpediaDestination
import com.tanah.daily929.dev.tanahpedia.TanahpediaShellContext
import com.tanah.daily929.dev.tanahpedia.TanahpediaState
import com.tanah.daily929.dev.tanahpedia.isTanahpedia

/**
 * The declarative product shell. Compose observes [ShellState]; the navigator
 * and Back pipeline remain the behavioral edges. Route changes use spatial
 * Material transitions, while live predictive-back progress scales and drifts
 * the current surface without changing the consumption pipeline. One root
 * semantics opt-in exposes nested test tags through the UiAutomator resource-id
 * channel; modal windows carry their own opt-in because they compose into
 * separate windows.
 */
@Composable
internal fun ProductShellScreen(
    state: ShellState,
    navigator: ShellNavigator,
    backPipeline: ShellBackPipeline,
) {
    val windowMetrics = rememberShellWindowMetrics()
    Surface(
        modifier = Modifier
            .fillMaxSize()
            .semantics { testTagsAsResourceId = true },
        color = MaterialTheme.colorScheme.background,
    ) {
        CompositionLocalProvider(
            LocalShellWindowMetrics provides windowMetrics,
            LocalShellBackPipeline provides backPipeline,
        ) {
            ProductShellContent(state, navigator, backPipeline, windowMetrics)
        }
    }
}

@Composable
private fun ProductShellContent(
    state: ShellState,
    navigator: ShellNavigator,
    backPipeline: ShellBackPipeline,
    windowMetrics: ShellWindowMetrics,
) {
    val isReader = state.navigationModel.currentRoute() is ShellRoute.PerekReader
    val keepInPane = windowMetrics.hasObstructingHinge && !isReader
    Box {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .graphicsLayer {
                    val progress = if (keepInPane) 0f else state.predictiveBackProgress
                    val scale = ShellMotion.predictiveScale(progress)
                    scaleX = scale
                    scaleY = scale
                    translationX = ShellMotion.predictiveTranslationPx(
                        progress = progress,
                        edgeDirection = state.predictiveBackEdgeDirection,
                        maxTranslationPx = PREDICTIVE_BACK_TRANSLATION.dp.toPx(),
                    )
                },
        ) {
            if (!state.startupComplete && !state.suppressStartupLoading) {
                OrdinaryHingePane(windowMetrics) { LoadingScreen() }
            } else {
                val capsuleVisible = true
                val navigationVersion = state.navigationVersion
                ShellNavigationContent(state, navigator, capsuleVisible, navigationVersion, windowMetrics)
                ShellCapsuleOverlay(
                    state = state,
                    windowMetrics = windowMetrics,
                    keepInPane = keepInPane,
                    onBack = backPipeline::handleBackPress,
                    onHome = navigator::navigateHome,
                )
            }
        }
        if (state.indexPickerVisible) {
            state.catalog?.let { catalog ->
                IndexPickerDialog(
                    catalog = catalog,
                    currentPerekId = pickerTargetPerekId(
                        readerPerekId = state.readerSurface?.displayedPerekId,
                        featuredPerekId = (state.featuredCard as? FeaturedCardUiState.Resolved)?.model?.perekId,
                    ),
                    onDismiss = navigator::closeIndexPicker,
                    onPerekChosen = { perekId ->
                        navigator.closeIndexPicker()
                        navigator.pushUser(
                            ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.CALENDAR, perekId = perekId),
                        )
                    },
                )
            }
        }
        if (state.exitPromptVisible) {
            ExitConfirmationPrompt(backPipeline::resolveExitPrompt)
        }
    }
}

@Composable
private fun ShellNavigationContent(
    state: ShellState,
    navigator: ShellNavigator,
    capsuleVisible: Boolean,
    navigationVersion: Int,
    windowMetrics: ShellWindowMetrics,
) {
    val frame = ShellNavigationFrame(
        route = state.navigationModel.currentRoute(),
        version = navigationVersion,
        depth = state.navigationModel.stackSnapshot().size,
    )
    LaunchedEffect(navigationVersion) {
        if (LEARNING_CALENDAR_ROUTE !in state.navigationModel.stackSnapshot()) {
            state.learningCalendar = LearningCalendarState()
        }
    }
    val railVisible = ShellAdaptive.navigationRailVisible(windowMetrics)
    Row(modifier = Modifier.fillMaxSize()) {
        ShellAdaptiveRail(frame.route, navigator, railVisible)
        BoxWithConstraints(modifier = Modifier.weight(1f)) {
            val contentWindowMetrics = if (railVisible) {
                ShellAdaptive.windowInsideNavigationRail(windowMetrics, contentWidthDp = maxWidth.value)
            } else {
                windowMetrics
            }
            ShellAnimatedNavigationContent(
                frame = frame,
                state = state,
                navigator = navigator,
                capsuleVisible = capsuleVisible,
                windowMetrics = contentWindowMetrics,
            )
        }
    }
}

@Composable
private fun ShellAdaptiveRail(
    currentRoute: ShellRoute,
    navigator: ShellNavigator,
    railVisible: Boolean,
) {
    if (!railVisible) {
        return
    }
    AdaptiveNavigationRail(
        currentRoute = currentRoute,
        onHome = navigator::navigateHome,
        onSearch = {
            navigator.pushRailDestination(ShellRoute.HomeSearch)
        },
        onIndexPicker = navigator::openIndexPicker,
        onPreferences = {
            navigator.pushRailDestination(ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.PREFERENCES))
        },
    )
}

/** Saveable and repository dependencies shared by shell destination content. */
internal class ShellDestinationDependencies(
    val discoveryState: SaveableStateHolder,
    val pediaState: TanahpediaState,
    val moadim: MoadimRepository,
    val catalogueScrollState: LazyListState,
)

@Composable
internal fun ShellDestination(
    route: ShellRoute,
    depth: Int,
    environment: ShellNavigationEnvironment,
    dependencies: ShellDestinationDependencies,
) {
    val discoveryState = dependencies.discoveryState
    val pediaState = dependencies.pediaState
    val moadim = dependencies.moadim
    val catalogueScrollState = dependencies.catalogueScrollState
    val state = environment.state
    val navigator = environment.navigator
    val capsuleVisible = environment.capsuleVisible
    val windowMetrics = environment.windowMetrics
    when (route) {
        is ShellRoute.Home -> HomeScreen(
            snapshot = HomeScreenSnapshot(
                featuredState = state.featuredCard,
                masoraVisible = state.preferences?.masoraMenuEnabled == true,
                capsuleVisible = capsuleVisible,
                preferenceVersion = state.preferenceVersion,
            ),
            windowMetrics = windowMetrics,
            callbacks = homeCallbacks(navigator),
        )
        ShellRoute.HomeSearch ->
            discoveryState.SaveableStateProvider(checkNotNull(route.discoveryStateKey(depth))) {
                GlobalSearchDestination(state, navigator, capsuleVisible)
            }
        ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.MOADIM_LIST) ->
            MoadimListScreen(moadim, capsuleVisible, catalogueScrollState) { slug ->
                navigator.pushUser(ShellRoute.MoedDetail(slug))
            }
        ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.AUTHORS) ->
            discoveryState.SaveableStateProvider(checkNotNull(route.discoveryStateKey(depth))) {
                AuthorsDestination(state, capsuleVisible, windowMetrics)
            }
        ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.BOOKMARKS) ->
            BookmarksDestination(state, navigator, capsuleVisible, windowMetrics)
        is ShellRoute.MoedDetail ->
            discoveryState.SaveableStateProvider(checkNotNull(route.discoveryStateKey(depth))) {
                MoedDetailDestination(moadim, route.slug, state, capsuleVisible)
            }
        else -> if (route.isTanahpedia()) {
            TanahpediaDestination(
                route,
                depth,
                pediaState,
                TanahpediaShellContext(state, navigator, capsuleVisible, windowMetrics),
            )
        } else {
            ScaffoldDestinationContent(route, state, capsuleVisible, windowMetrics, navigator)
        }
    }
}

/** Renders implemented non-home destinations and the remaining scaffold surfaces. */
@Composable
private fun ScaffoldDestinationContent(
    route: ShellRoute,
    state: ShellState,
    capsuleVisible: Boolean,
    windowMetrics: ShellWindowMetrics,
    navigator: ShellNavigator,
) {
    val scaffoldDestination = (route as? ShellRoute.Scaffold)?.destination
    if (scaffoldDestination == ShellRoute.ScaffoldDestination.MASORA) {
        MasoraDestinationContent(state, capsuleVisible)
        return
    }
    val packInteraction = scaffoldDestination
        ?.takeIf { it == ShellRoute.ScaffoldDestination.PREFERENCES }
        ?.let { state.perushimPackInteraction }
    val infoDestination = scaffoldDestination?.takeIf { it in INFO_DESTINATIONS }
    if (infoDestination != null) {
        InfoDestinationContent(infoDestination, capsuleVisible, windowMetrics, navigator)
    } else if (route is ShellRoute.ArticleList || route is ShellRoute.ArticleDetail) {
        ArticleDestination(route, state, navigator, capsuleVisible)
    } else if (packInteraction != null) {
        PreferencesScreen(
            interaction = packInteraction,
            state = state,
            consumeDownloadRequest = {
                val requested = state.perushimDownloadRequested
                state.perushimDownloadRequested = false
                requested
            },
            host = PreferencesHost(
                capsuleVisible = capsuleVisible,
                windowMetrics = windowMetrics,
                onOpenBookmarks = {
                    navigator.pushUser(ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.BOOKMARKS))
                },
            ),
        )
    } else if (route == LEARNING_CALENDAR_ROUTE) {
        LearningCalendarDestinationContent(state, capsuleVisible, windowMetrics, navigator)
    } else if (
        scaffoldDestination == ShellRoute.ScaffoldDestination.PARASHA_LIST ||
        route is ShellRoute.ParashaReader ||
        route is ShellRoute.TiqqunOccasionReader
    ) {
        ParashaDestination(route, state, capsuleVisible, windowMetrics, navigator)
    } else {
        ScaffoldScreen(
            route = route,
            inputs = ScaffoldScreenInputs(
                state = state,
                resolutionSummary = state.scaffoldResolutionSummary,
                capsuleVisible = capsuleVisible,
                windowMetrics = windowMetrics,
                navigator = navigator,
            ),
        )
    }
}

/** The parasha list, weekly reader, or special-day occasion reader destination. */
@Composable
private fun ParashaDestination(
    route: ShellRoute,
    state: ShellState,
    capsuleVisible: Boolean,
    windowMetrics: ShellWindowMetrics,
    navigator: ShellNavigator,
) {
    ParashaDestinationContent(
        ParashaDestinationInput(
            parashaRoute = route as? ShellRoute.ParashaReader,
            occasionRoute = route as? ShellRoute.TiqqunOccasionReader,
            state = state,
            capsuleVisible = capsuleVisible,
            windowMetrics = windowMetrics,
            navigator = navigator,
        ),
    )
}

/** Creates the route-binding callbacks exactly like the imperative home binder did. */
private fun homeCallbacks(navigator: ShellNavigator): HomeScreenCallbacks =
    object : HomeScreenCallbacks {
        override fun onPreferences() =
            navigator.pushUser(ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.PREFERENCES))

        override fun onSearch() = navigator.pushUser(ShellRoute.HomeSearch)

        override fun onFeaturedOpen() {
            navigator.featuredBinder?.openFeatured()
        }

        override fun onFeaturedRetry() {
            navigator.featuredBinder?.retry()
        }

        override fun onTile(destination: ShellRoute.ScaffoldDestination) =
            navigator.pushUser(ShellRoute.Scaffold(destination))

        override fun onIndexPicker() = navigator.openIndexPicker()
    }

private val LEARNING_CALENDAR_ROUTE = ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.LEARNING_CALENDAR)
private const val PREDICTIVE_BACK_TRANSLATION = 48
