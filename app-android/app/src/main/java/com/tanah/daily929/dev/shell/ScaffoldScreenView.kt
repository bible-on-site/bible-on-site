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
import androidx.compose.foundation.layout.absolutePadding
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
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.movableContentOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.reader.ui.perushim.PerushimSheetContent
import com.tanah.daily929.dev.reader.ui.perushim.PerushimSheetPresentation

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
    inputs: ScaffoldScreenInputs,
) {
    if (route is ShellRoute.PerekReader) {
        ReaderScaffoldScreen(route, inputs)
    } else {
        SingleScaffoldColumn(
            title = when (route) {
                is ShellRoute.Scaffold -> route.destination.scaffoldTitle
                else -> ShellCopy.LOADING_TITLE
            },
            resolutionSummary = inputs.resolutionSummary,
            capsuleVisible = inputs.capsuleVisible,
            windowMetrics = inputs.windowMetrics,
            automation = false,
        )
    }
}

@Composable
private fun ReaderScaffoldScreen(
    route: ShellRoute.PerekReader,
    inputs: ScaffoldScreenInputs,
) {
    val state = inputs.state
    val resolutionSummary = inputs.resolutionSummary
    val capsuleVisible = inputs.capsuleVisible
    val windowMetrics = inputs.windowMetrics
    val navigator = inputs.navigator
    val layoutWindow = insetAdjustedWindowMetrics(windowMetrics)
    val layout = ReaderAdaptivePlanner.readerLayout(layoutWindow)
    val companionActive = layout.arrangement != ReaderPaneArrangement.SINGLE
    val liveReaderSurface = state.readerSurface
    LaunchedEffect(companionActive, liveReaderSurface) {
        liveReaderSurface?.perushimChrome?.selector?.setCompanionPaneActive(companionActive)
    }
    // The movable identity must not key mutable reader position fields: user
    // navigation rewrites the route for process death, and keying those values
    // would recreate the AndroidView on a fold or font-scale recomposition.
    // Route-identity changes already advance the navigation content key, which
    // disposes this composition intentionally.
    val readerPaneContent = remember(navigator) {
        movableContentOf<Modifier> { modifier ->
            ReaderPane(
                route = route,
                resolutionSummary = resolutionSummary,
                capsuleVisible = capsuleVisible,
                navigator = navigator,
                modifier = modifier,
            )
        }
    }
    val companionPaneContent = remember(state, capsuleVisible) {
        movableContentOf<Modifier> { modifier ->
            ReaderCompanionPane(
                state = state,
                capsuleVisible = capsuleVisible,
                modifier = modifier,
            )
        }
    }
    when (layout.arrangement) {
        ReaderPaneArrangement.SINGLE -> Box(
            modifier = Modifier
                .fillMaxSize()
                .background(MaterialTheme.colorScheme.background)
                .windowInsetsPadding(WindowInsets.safeDrawing)
                .absolutePadding(
                    left = layout.singlePaneInsets.leftDp.dp,
                    top = layout.singlePaneInsets.topDp.dp,
                    right = layout.singlePaneInsets.rightDp.dp,
                    bottom = layout.singlePaneInsets.bottomDp.dp,
                ),
        ) {
            readerPaneContent(Modifier.fillMaxSize())
        }
        ReaderPaneArrangement.VERTICAL_SPREAD -> ReaderVerticalSpread(
            layout = layout,
            readerPaneContent = readerPaneContent,
            companionPaneContent = companionPaneContent,
        )
        ReaderPaneArrangement.HORIZONTAL_SPLIT -> ReaderHorizontalSplit(
            layout = layout,
            readerPaneContent = readerPaneContent,
            companionPaneContent = companionPaneContent,
        )
    }
}

/** Scripture on the physical right and the perushim companion on the left. */
@Composable
private fun ReaderVerticalSpread(
    layout: ReaderAdaptiveLayout,
    readerPaneContent: @Composable (Modifier) -> Unit,
    companionPaneContent: @Composable (Modifier) -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.safeDrawing),
    ) {
        // The shell is pinned RTL, so the first row child is the physical right pane.
        readerPaneContent(
            Modifier
                .weight(layout.primaryWeight)
                .fillMaxHeight(),
        )
        if (layout.gapDp > 0f) {
            Spacer(modifier = Modifier.width(layout.gapDp.dp))
        }
        companionPaneContent(
            Modifier
                .weight(layout.secondaryWeight)
                .fillMaxHeight(),
        )
    }
}

/** Scripture above a tabletop hinge and the perushim companion below it. */
@Composable
private fun ReaderHorizontalSplit(
    layout: ReaderAdaptiveLayout,
    readerPaneContent: @Composable (Modifier) -> Unit,
    companionPaneContent: @Composable (Modifier) -> Unit,
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.safeDrawing),
    ) {
        readerPaneContent(
            Modifier
                .weight(layout.primaryWeight)
                .fillMaxWidth(),
        )
        if (layout.gapDp > 0f) {
            Spacer(modifier = Modifier.height(layout.gapDp.dp))
        }
        companionPaneContent(
            Modifier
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
        // The Compose wrapper carries the production-spelled migration id even
        // in validation lanes whose native view resource package has a lane suffix.
        modifier = modifier.testTag(ShellAutomation.resourceId("PerekReaderSurface")),
        color = MaterialTheme.colorScheme.background,
    ) {
        if (canHostReader) {
            // The navigator owns surface release: adaptive movable-content relocation is
            // a composition move, not a reader lifetime boundary.
            AndroidView(
                factory = { requireNotNull(navigator.readerSurfaces.create(activity, route)) },
                modifier = Modifier.fillMaxSize(),
            )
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

/** Docked perushim selector used as the reader's adaptive companion pane. */
@Composable
private fun ReaderCompanionPane(
    state: ShellState,
    capsuleVisible: Boolean,
    modifier: Modifier,
) {
    Surface(
        modifier = modifier.automationResourceId("ReaderCompanionPane", COMPANION_TITLE),
        color = MaterialTheme.colorScheme.surfaceContainerLow,
    ) {
        val controller = state.readerSurface?.perushimChrome
        Box(
            modifier = Modifier
                .fillMaxSize()
                .padding(top = if (capsuleVisible) CAPSULE_CLEARANCE.dp else 0.dp),
        ) {
            if (controller != null) {
                PerushimSheetContent(
                    controller = controller,
                    presentation = PerushimSheetPresentation.DOCKED_COMPANION_PANE,
                    modifier = Modifier.fillMaxSize(),
                )
            } else {
                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .verticalScroll(rememberScrollState())
                        .padding(horizontal = 24.dp)
                        .padding(top = 24.dp, bottom = 24.dp),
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
    }
}

internal val ShellRoute.ScaffoldDestination.scaffoldTitle: String
    get() = DESTINATION_TITLES[this] ?: routeName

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
private const val COMPANION_TITLE = "פירושים"
private const val COMPANION_EMPTY_COPY = "בחרו פירושים כדי ללמוד אותם לצד הפרק."
private const val CAPSULE_CLEARANCE = 64
