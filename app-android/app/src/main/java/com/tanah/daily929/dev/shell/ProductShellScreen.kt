package com.tanah.daily929.dev.shell

import android.provider.Settings
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.ContentTransform
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogProperties
import com.tanah.daily929.dev.BuildConfig
import com.tanah.daily929.dev.content.AndroidContentDatabaseFactory
import com.tanah.daily929.dev.content.BundledContentDatabaseContracts
import com.tanah.daily929.dev.masora.ui.MasoraReaderScreen
import com.tanah.daily929.dev.moadim.MoadimListScreen
import com.tanah.daily929.dev.moadim.MoedDetailScreen
import com.tanah.daily929.dev.moadim.createMoadimRepository
import com.tanah.daily929.dev.navigation.BackNavigationPolicy
import com.tanah.daily929.dev.articles.ui.ArticleDetailActions
import com.tanah.daily929.dev.articles.ui.ArticleDetailScreen
import com.tanah.daily929.dev.articles.ui.ArticleListScreen
import com.tanah.daily929.dev.navigation.ExitConfirmationController
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.reader.text.DivineNameMaskingOptions
import com.tanah.daily929.dev.reader.text.divineNameMaskingOptions
import com.tanah.daily929.dev.shell.calendar.LearningCalendarHost
import com.tanah.daily929.dev.shell.calendar.LearningCalendarScreen
import com.tanah.daily929.dev.shell.calendar.LearningCalendarState
import com.tanah.daily929.dev.shell.home.HomeScreen
import com.tanah.daily929.dev.shell.home.HomeScreenCallbacks
import com.tanah.daily929.dev.shell.preferences.PreferencesScreen
import com.tanah.daily929.dev.shell.search.GlobalSearchScreen
import com.tanah.daily929.dev.shell.search.rememberGlobalSearchState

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
        Box(
            modifier = Modifier
                .fillMaxSize()
                .graphicsLayer {
                    val scale = ShellMotion.predictiveScale(state.predictiveBackProgress)
                    scaleX = scale
                    scaleY = scale
                    translationX = ShellMotion.predictiveTranslationPx(
                        progress = state.predictiveBackProgress,
                        edgeDirection = state.predictiveBackEdgeDirection,
                        maxTranslationPx = PREDICTIVE_BACK_TRANSLATION.dp.toPx(),
                    )
                },
        ) {
            if (!state.startupComplete) {
                LoadingScreen()
            } else {
                val capsuleVisible = isBackCapsuleVisible(state)
                val navigationVersion = state.navigationVersion
                val capsuleBackEnabled = BackNavigationPolicy.backEnabled(
                    navigationHistoryPresent = state.navigationModel.canPop,
                    transientSurfacePresent = state.indexPickerVisible,
                )
                ShellNavigationContent(state, navigator, capsuleVisible, navigationVersion, windowMetrics)
                ShellCapsuleOverlay(
                    visible = capsuleVisible,
                    backEnabled = capsuleBackEnabled,
                    railVisible = ShellAdaptive.navigationRailVisible(windowMetrics),
                    onBack = backPipeline::handleBackPress,
                    onHome = navigator::navigateHome,
                )
            }
        }
        if (state.indexPickerVisible) {
            state.catalog?.let { catalog ->
                IndexPickerDialog(
                    catalog = catalog,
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
private fun isBackCapsuleVisible(state: ShellState): Boolean =
    remember(state.preferences, state.preferenceVersion) {
        state.preferences?.inAppBackButton == AppPreferences.IN_APP_BACK_SHOW
    }

@Composable
private fun ShellCapsuleOverlay(
    visible: Boolean,
    backEnabled: Boolean,
    railVisible: Boolean,
    onBack: () -> Unit,
    onHome: () -> Unit,
) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .windowInsetsPadding(WindowInsets.safeDrawing)
            .padding(start = if (railVisible) ShellAdaptive.NAVIGATION_RAIL_WIDTH_DP.dp else 0.dp),
    ) {
        if (visible) {
            // In the forced-RTL shell, start is the physical right edge.
            CapsuleTopBar(
                backEnabled = backEnabled,
                onBack = onBack,
                onHome = onHome,
                modifier = Modifier
                    .align(Alignment.TopStart)
                    .padding(8.dp),
            )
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
    val contentWindowMetrics = ShellAdaptive.windowInsideNavigationRail(windowMetrics, railVisible)
    Row(modifier = Modifier.fillMaxSize()) {
        ShellAdaptiveRail(frame.route, navigator, railVisible)
        Box(modifier = Modifier.weight(1f)) {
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

@Composable
private fun ShellAnimatedNavigationContent(
    frame: ShellNavigationFrame,
    state: ShellState,
    navigator: ShellNavigator,
    capsuleVisible: Boolean,
    windowMetrics: ShellWindowMetrics,
) {
    val searchState = rememberGlobalSearchState(state.navigationModel.stackSnapshot())
    val context = LocalContext.current
    val moadim = remember(context.applicationContext) { createMoadimRepository(context) }
    val catalogueScrollState = rememberLazyListState()
    val animationsEnabled = remember {
        Settings.Global.getFloat(
            context.contentResolver,
            Settings.Global.ANIMATOR_DURATION_SCALE,
            1f,
        ) != 0f
    }
    AnimatedContent(
        targetState = frame,
        modifier = Modifier.fillMaxSize(),
        transitionSpec = {
            shellNavigationTransition(animationsEnabled, initialState.depth, targetState.depth)
        },
        label = "ShellNavigation",
        contentKey = { if (it.route == ShellRoute.HomeSearch) -it.depth else it.version },
    ) { target ->
        when (val route = target.route) {
            is ShellRoute.Home -> HomeScreen(
                featuredState = state.featuredCard,
                masoraVisible = state.preferences?.masoraMenuEnabled == true,
                capsuleVisible = capsuleVisible,
                preferenceVersion = state.preferenceVersion,
                windowMetrics = windowMetrics,
                callbacks = homeCallbacks(navigator),
            )
            ShellRoute.HomeSearch -> searchState.SaveableStateProvider(target.depth) {
                GlobalSearchScreen(state.catalog, capsuleVisible) { hit ->
                    when (val destination = hit.route) {
                        null -> navigator.openIndexPicker()
                        ShellRoute.Home -> navigator.navigateHome()
                        else -> navigator.pushUser(destination)
                    }
                }
            }
            ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.MOADIM_LIST) ->
                MoadimListScreen(moadim, capsuleVisible, catalogueScrollState) { slug ->
                    navigator.pushUser(ShellRoute.MoedDetail(slug))
                }
            is ShellRoute.MoedDetail -> {
                val preferences = state.preferences
                val masking = remember(preferences, state.preferenceVersion) {
                    preferences?.divineNameMaskingOptions() ?: DivineNameMaskingOptions.DISABLED
                }
                MoedDetailScreen(moadim, route.slug, state.catalog, capsuleVisible, masking)
            }
            else -> ScaffoldDestinationContent(route, state, capsuleVisible, windowMetrics, navigator)
        }
    }
}

private fun shellNavigationTransition(animationsEnabled: Boolean, fromDepth: Int, toDepth: Int): ContentTransform =
    when {
        !animationsEnabled -> EnterTransition.None togetherWith ExitTransition.None
        toDepth > fromDepth ->
            // Hebrew RTL forward motion mirrors Android's LTR push choreography.
            (slideInHorizontally { width -> -width / NAVIGATION_PARALLAX_DIVISOR } + fadeIn())
                .togetherWith(slideOutHorizontally { width -> width / NAVIGATION_PARALLAX_DIVISOR } + fadeOut())
        toDepth < fromDepth ->
            (slideInHorizontally { width -> width / NAVIGATION_PARALLAX_DIVISOR } + fadeIn())
                .togetherWith(slideOutHorizontally { width -> -width / NAVIGATION_PARALLAX_DIVISOR } + fadeOut())
        else -> fadeIn() togetherWith fadeOut()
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
    if ((route as? ShellRoute.Scaffold)?.destination == ShellRoute.ScaffoldDestination.MASORA) {
        val context = LocalContext.current
        val database = remember(context) {
            AndroidContentDatabaseFactory.create(
                context,
                BundledContentDatabaseContracts.TANAH_VIEW,
                "${BuildConfig.VERSION_NAME}+${BuildConfig.VERSION_CODE}",
            )
        }
        MasoraReaderScreen(database, state.preferences, capsuleVisible)
        return
    }

    val packInteraction = (route as? ShellRoute.Scaffold)
        ?.takeIf { it.destination == ShellRoute.ScaffoldDestination.PREFERENCES }
        ?.let { state.perushimPackInteraction }
    if (route is ShellRoute.ArticleList || route is ShellRoute.ArticleDetail) {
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
            capsuleVisible = capsuleVisible,
            windowMetrics = windowMetrics,
        )
    } else if (route == LEARNING_CALENDAR_ROUTE) {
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

@Composable
private fun ArticleDestination(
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

private data class ShellNavigationFrame(
    val route: ShellRoute,
    val version: Int,
    val depth: Int,
)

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

@Composable
private fun ExitConfirmationPrompt(resolve: (Boolean) -> Unit) {
    AlertDialog(
        onDismissRequest = { resolve(false) },
        modifier = Modifier
            .widthIn(max = EXIT_DIALOG_MAX_WIDTH.dp)
            .semantics {
                testTagsAsResourceId = true
                testTag = ShellAutomation.resourceId("ExitConfirmationCard")
                paneTitle = ExitConfirmationController.TITLE
                contentDescription = ExitConfirmationController.TITLE
            },
        properties = DialogProperties(dismissOnClickOutside = true),
        title = {
            Text(
                text = ExitConfirmationController.TITLE,
                modifier = Modifier
                    .automationResourceId("ExitConfirmationTitle", ExitConfirmationController.TITLE)
                    .semantics { heading() },
            )
        },
        text = {
            Text(
                text = ExitConfirmationController.MESSAGE,
                modifier = Modifier.automationResourceId(
                    "ExitConfirmationMessage",
                    ExitConfirmationController.MESSAGE,
                ),
            )
        },
        confirmButton = {
            TextButton(
                onClick = { resolve(true) },
                modifier = Modifier
                    .heightIn(min = MIN_TOUCH_TARGET.dp)
                    .automationResourceId(
                        "ExitConfirmationExit",
                        ExitConfirmationController.EXIT_LABEL,
                    ),
                colors = ButtonDefaults.textButtonColors(
                    contentColor = MaterialTheme.colorScheme.error,
                ),
            ) {
                Text(ExitConfirmationController.EXIT_LABEL)
            }
        },
        dismissButton = {
            TextButton(
                onClick = { resolve(false) },
                modifier = Modifier
                    .heightIn(min = MIN_TOUCH_TARGET.dp)
                    .automationResourceId(
                        "ExitConfirmationStay",
                        ExitConfirmationController.STAY_LABEL,
                    ),
            ) {
                Text(ExitConfirmationController.STAY_LABEL)
            }
        },
    )
}

private val LEARNING_CALENDAR_ROUTE = ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.LEARNING_CALENDAR)
private const val PREDICTIVE_BACK_TRANSLATION = 48
private const val NAVIGATION_PARALLAX_DIVISOR = 4
private const val EXIT_DIALOG_MAX_WIDTH = 400
private const val MIN_TOUCH_TARGET = 48
