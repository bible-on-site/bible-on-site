package com.tanah.daily929.dev.shell

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.tanah.daily929.dev.navigation.ShellRoute

/**
 * Temporary Material 3 scaffold surfaces for destinations whose content
 * arrives with later slices. Large windows cap prose at readable widths. The
 * reader scaffold already uses the adaptive spread contract: scripture stays
 * on the physical right in an RTL book posture, companion study content sits
 * on the left, and a tabletop hinge separates upper and lower panes without
 * content crossing the fold.
 */
@Composable
internal fun ScaffoldScreen(
    route: ShellRoute,
    resolutionSummary: List<Pair<String, String>>,
    capsuleVisible: Boolean,
    windowMetrics: ShellWindowMetrics,
    navigator: ShellNavigator,
) {
    if (route is ShellRoute.PerekReader) {
        ReaderScaffoldScreen(route, resolutionSummary, capsuleVisible, windowMetrics, navigator)
    } else {
        SingleScaffoldColumn(
            title = when (route) {
                is ShellRoute.HomeSearch -> ShellCopy.SEARCH_PLACEHOLDER
                is ShellRoute.Scaffold -> DESTINATION_TITLES[route.destination] ?: route.destination.routeName
                else -> ShellCopy.LOADING_TITLE
            },
            resolutionSummary = resolutionSummary,
            capsuleVisible = capsuleVisible,
            windowMetrics = windowMetrics,
            automation = false,
        )
    }
}

@Composable
private fun ReaderScaffoldScreen(
    route: ShellRoute.PerekReader,
    resolutionSummary: List<Pair<String, String>>,
    capsuleVisible: Boolean,
    windowMetrics: ShellWindowMetrics,
    navigator: ShellNavigator,
) {
    val layoutWindow = insetAdjustedWindowMetrics(windowMetrics)
    val layout = ShellAdaptive.readerLayout(layoutWindow)
    when (layout.arrangement) {
        ReaderPaneArrangement.SINGLE -> Box(
            modifier = Modifier
                .fillMaxSize()
                .background(MaterialTheme.colorScheme.background)
                .windowInsetsPadding(WindowInsets.safeDrawing),
        ) {
            ReaderPane(
                route = route,
                resolutionSummary = resolutionSummary,
                capsuleVisible = capsuleVisible,
                navigator = navigator,
                modifier = Modifier.fillMaxSize(),
            )
        }
        ReaderPaneArrangement.VERTICAL_SPREAD -> ReaderVerticalSpread(
            route = route,
            resolutionSummary = resolutionSummary,
            capsuleVisible = capsuleVisible,
            navigator = navigator,
            layout = layout,
        )
        ReaderPaneArrangement.HORIZONTAL_SPLIT -> ReaderHorizontalSplit(
            route = route,
            resolutionSummary = resolutionSummary,
            capsuleVisible = capsuleVisible,
            navigator = navigator,
            layout = layout,
        )
    }
}

@Composable
private fun ReaderVerticalSpread(
    route: ShellRoute.PerekReader,
    resolutionSummary: List<Pair<String, String>>,
    capsuleVisible: Boolean,
    navigator: ShellNavigator,
    layout: ReaderAdaptiveLayout,
) {
    Row(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.safeDrawing),
    ) {
        // The shell is pinned RTL, so the first row child is the physical right pane.
        ReaderPane(
            route = route,
            resolutionSummary = resolutionSummary,
            capsuleVisible = capsuleVisible,
            navigator = navigator,
            modifier = Modifier
                .weight(layout.primaryWeight)
                .fillMaxHeight(),
        )
        if (layout.gapDp > 0f) {
            Spacer(modifier = Modifier.width(layout.gapDp.dp))
        }
        ReaderCompanionPane(
            capsuleVisible = capsuleVisible,
            modifier = Modifier
                .weight(layout.secondaryWeight)
                .fillMaxHeight(),
        )
    }
}

@Composable
private fun ReaderHorizontalSplit(
    route: ShellRoute.PerekReader,
    resolutionSummary: List<Pair<String, String>>,
    capsuleVisible: Boolean,
    navigator: ShellNavigator,
    layout: ReaderAdaptiveLayout,
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.safeDrawing),
    ) {
        ReaderPane(
            route = route,
            resolutionSummary = resolutionSummary,
            capsuleVisible = capsuleVisible,
            navigator = navigator,
            modifier = Modifier
                .weight(layout.primaryWeight)
                .fillMaxWidth(),
        )
        if (layout.gapDp > 0f) {
            Spacer(modifier = Modifier.height(layout.gapDp.dp))
        }
        ReaderCompanionPane(
            capsuleVisible = capsuleVisible,
            modifier = Modifier
                .weight(layout.secondaryWeight)
                .fillMaxWidth(),
        )
    }
}

@Composable
private fun insetAdjustedWindowMetrics(windowMetrics: ShellWindowMetrics): ShellWindowMetrics {
    val density = LocalDensity.current
    val layoutDirection = LocalLayoutDirection.current
    val safeDrawing = WindowInsets.safeDrawing
    return ShellAdaptive.windowInsideInsets(
        window = windowMetrics,
        leftDp = with(density) { safeDrawing.getLeft(density, layoutDirection).toDp().value },
        topDp = with(density) { safeDrawing.getTop(density).toDp().value },
        rightDp = with(density) { safeDrawing.getRight(density, layoutDirection).toDp().value },
        bottomDp = with(density) { safeDrawing.getBottom(density).toDp().value },
    )
}

@Composable
private fun SingleScaffoldColumn(
    title: String,
    resolutionSummary: List<Pair<String, String>>,
    capsuleVisible: Boolean,
    windowMetrics: ShellWindowMetrics,
    automation: Boolean,
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.safeDrawing)
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 24.dp)
            .padding(top = if (capsuleVisible) CAPSULE_CLEARANCE.dp else 24.dp, bottom = 24.dp)
            .then(
                if (automation) {
                    Modifier.testTag(ShellAutomation.resourceId("PerekReaderSurface"))
                } else {
                    Modifier
                },
            ),
    ) {
        Box(
            modifier = Modifier.fillMaxWidth(),
            contentAlignment = Alignment.TopCenter,
        ) {
            Column(
                modifier = Modifier
                    .widthIn(max = ShellAdaptive.scaffoldContentMaxWidthDp(windowMetrics).dp)
                    .fillMaxWidth(),
            ) {
                ScaffoldTextContent(title, resolutionSummary)
            }
        }
    }
}

@Composable
private fun ReaderPane(
    route: ShellRoute.PerekReader,
    resolutionSummary: List<Pair<String, String>>,
    capsuleVisible: Boolean,
    navigator: ShellNavigator,
    modifier: Modifier,
) {
    val context = LocalContext.current
    val activity = context.findActivity()
    val canHostReader = activity != null && navigator.readerSurfaceAvailable
    Surface(
        modifier = modifier.then(
            if (canHostReader) Modifier else Modifier.testTag(ShellAutomation.resourceId("PerekReaderSurface")),
        ),
        color = MaterialTheme.colorScheme.background,
    ) {
        if (canHostReader) {
            key(route) {
                AndroidView(
                    factory = { requireNotNull(navigator.createReaderSurface(activity, route)) },
                    modifier = Modifier.fillMaxSize(),
                )
            }
        } else {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 24.dp)
                    .padding(top = if (capsuleVisible) CAPSULE_CLEARANCE.dp else 24.dp, bottom = 24.dp),
            ) {
                ScaffoldTextContent(READER_SCAFFOLD_TITLE, resolutionSummary)
            }
        }
    }
}

private tailrec fun Context.findActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
}

@Composable
private fun ReaderCompanionPane(
    capsuleVisible: Boolean,
    modifier: Modifier,
) {
    Surface(
        modifier = modifier.automationResourceId("ReaderCompanionPane", COMPANION_TITLE),
        color = MaterialTheme.colorScheme.surfaceContainerLow,
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 24.dp)
                .padding(top = if (capsuleVisible) CAPSULE_CLEARANCE.dp else 24.dp, bottom = 24.dp),
        ) {
            Text(
                text = COMPANION_TITLE,
                color = MaterialTheme.colorScheme.onSurface,
                style = MaterialTheme.typography.headlineSmall,
            )
            Spacer(modifier = Modifier.height(10.dp))
            Text(
                text = COMPANION_EMPTY_COPY,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                style = MaterialTheme.typography.bodyMedium,
            )
        }
    }
}

@Composable
private fun ScaffoldTextContent(
    title: String,
    resolutionSummary: List<Pair<String, String>>,
) {
    Text(
        text = title,
        color = MaterialTheme.colorScheme.onSurface,
        style = MaterialTheme.typography.headlineMedium,
    )
    for ((label, value) in resolutionSummary) {
        Spacer(modifier = Modifier.height(10.dp))
        Text(
            text = "$label: $value",
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            style = MaterialTheme.typography.bodyMedium,
        )
    }
}

private val DESTINATION_TITLES = mapOf(
    ShellRoute.ScaffoldDestination.LEARNING_CALENDAR to "לוח שנה",
    ShellRoute.ScaffoldDestination.PARASHA_LIST to "פרשה על הפרק",
    ShellRoute.ScaffoldDestination.MASORA to "מסורה על הפרק",
    ShellRoute.ScaffoldDestination.MOADIM_LIST to "מועדים על הפרק",
    ShellRoute.ScaffoldDestination.TANAHPEDIA to "תנכפדיה",
    ShellRoute.ScaffoldDestination.AUTHORS to "הרבנים הכותבים",
    ShellRoute.ScaffoldDestination.BULLETIN to "עלון יומי",
    ShellRoute.ScaffoldDestination.CONTACT to "יצירת קשר",
    ShellRoute.ScaffoldDestination.DONATIONS to "תרומות",
    ShellRoute.ScaffoldDestination.TERMS to "תנאי שימוש ופרטיות",
    ShellRoute.ScaffoldDestination.PREFERENCES to "העדפות",
)

private const val READER_SCAFFOLD_TITLE = "שלד קורא הפרק"
private const val COMPANION_TITLE = "פרושים ומאמרים"
private const val COMPANION_EMPTY_COPY = "בחרו פסוק או מאמר כדי ללמוד אותו כאן לצד הפרק."
private const val CAPSULE_CLEARANCE = 64
