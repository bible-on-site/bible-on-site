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
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.State
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.SaveableStateHolder
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.articles.ui.LocalAuthorPortraitLoader
import com.tanah.daily929.dev.moadim.MoadimRepository
import com.tanah.daily929.dev.moadim.createMoadimRepository
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.tanahpedia.TanahpediaState
import com.tanah.daily929.dev.tanahpedia.rememberTanahpediaState

/** The platform's reach for a double tap (ViewConfiguration.DOUBLE_TAP_SLOP). */
private val DOUBLE_TAP_SLOP = 100.dp

/** Keeps the second tap of a double tap off the page that the first tap opened. */
private fun Modifier.ignoreSecondTapOnOpenedPage(depth: State<Int>): Modifier = pointerInput(Unit) {
    awaitPointerEventScope {
        var tappedDepth = 0
        var releasedAt = 0L
        var releasedPosition = Offset.Zero
        var ignoring = false
        while (true) {
            val event = awaitPointerEvent(PointerEventPass.Initial)
            val change = event.changes.first()
            if (event.type == PointerEventType.Press && event.changes.size == 1) {
                val repeatsTap = change.uptimeMillis - releasedAt < viewConfiguration.doubleTapTimeoutMillis &&
                    (change.position - releasedPosition).getDistance() < DOUBLE_TAP_SLOP.toPx()
                ignoring = repeatsTap && depth.value > tappedDepth
                if (!ignoring) tappedDepth = depth.value
            }
            if (ignoring) {
                event.changes.forEach { it.consume() }
                if (event.changes.none { it.pressed }) ignoring = false
            } else if (event.type == PointerEventType.Release) {
                releasedAt = change.uptimeMillis
                releasedPosition = change.position
            }
        }
    }
}

internal data class ShellNavigationFrame(
    val route: ShellRoute,
    val version: Int,
    val depth: Int,
)

internal data class ShellNavigationEnvironment(
    val state: ShellState,
    val navigator: ShellNavigator,
    val capsuleVisible: Boolean,
    val windowMetrics: ShellWindowMetrics,
)

@Composable
internal fun ShellAnimatedNavigationContent(
    frame: ShellNavigationFrame,
    state: ShellState,
    navigator: ShellNavigator,
    capsuleVisible: Boolean,
    windowMetrics: ShellWindowMetrics,
) {
    val discoveryState = rememberDiscoveryState(state.navigationModel.stackSnapshot())
    val pediaState = rememberTanahpediaState(state.navigationModel.stackSnapshot())
    val context = LocalContext.current
    val moadim = remember(context.applicationContext) { createMoadimRepository(context) }
    CompositionLocalProvider(LocalAuthorPortraitLoader provides state.articleFeature?.portraits) {
        ShellAnimatedDestinations(
            frame = frame,
            environment = ShellNavigationEnvironment(state, navigator, capsuleVisible, windowMetrics),
            discoveryState = discoveryState,
            pediaState = pediaState,
            moadim = moadim,
        )
    }
}

@Composable
private fun ShellAnimatedDestinations(
    frame: ShellNavigationFrame,
    environment: ShellNavigationEnvironment,
    discoveryState: SaveableStateHolder,
    pediaState: TanahpediaState,
    moadim: MoadimRepository,
) {
    val state = environment.state
    val navigator = environment.navigator
    val capsuleVisible = environment.capsuleVisible
    val windowMetrics = environment.windowMetrics
    val context = LocalContext.current
    val catalogueScrollState = rememberLazyListState()
    val animationsEnabled = remember {
        Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) != 0f
    }
    AnimatedContent(
        targetState = frame,
        modifier = Modifier.fillMaxSize().ignoreSecondTapOnOpenedPage(rememberUpdatedState(frame.depth)),
        transitionSpec = {
            shellNavigationTransition(
                animationsEnabled, windowMetrics.hasObstructingHinge, initialState.depth, targetState.depth,
            )
        },
        label = "ShellNavigation",
        contentKey = { it.route.discoveryStateKey(it.depth) ?: it.version },
    ) { target ->
        ShellRouteAnalyticsEffect(target.route)
        OrdinaryHingePane(windowMetrics, avoidHinge = target.route !is ShellRoute.PerekReader) { paneMetrics ->
            ShellDestination(
                route = target.route,
                depth = target.depth,
                environment = environment.copy(windowMetrics = paneMetrics),
                dependencies = ShellDestinationDependencies(
                    discoveryState = discoveryState,
                    pediaState = pediaState,
                    moadim = moadim,
                    catalogueScrollState = catalogueScrollState,
                ),
            )
        }
    }
}

private fun shellNavigationTransition(
    animationsEnabled: Boolean,
    hasObstructingHinge: Boolean,
    fromDepth: Int,
    toDepth: Int,
): ContentTransform = when {
    !animationsEnabled -> EnterTransition.None togetherWith ExitTransition.None
    hasObstructingHinge -> fadeIn() togetherWith fadeOut()
    toDepth > fromDepth ->
        // Hebrew RTL forward motion mirrors Android's LTR push choreography.
        (slideInHorizontally { width -> -width / NAVIGATION_PARALLAX_DIVISOR } + fadeIn())
            .togetherWith(slideOutHorizontally { width -> width / NAVIGATION_PARALLAX_DIVISOR } + fadeOut())
    toDepth < fromDepth ->
        (slideInHorizontally { width -> width / NAVIGATION_PARALLAX_DIVISOR } + fadeIn())
            .togetherWith(slideOutHorizontally { width -> -width / NAVIGATION_PARALLAX_DIVISOR } + fadeOut())
    else -> fadeIn() togetherWith fadeOut()
}

private const val NAVIGATION_PARALLAX_DIVISOR = 4
