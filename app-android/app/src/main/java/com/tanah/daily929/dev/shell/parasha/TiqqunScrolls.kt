package com.tanah.daily929.dev.shell.parasha

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.BoxWithConstraintsScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.pager.PagerState
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.parasha.HaftarahScroll
import com.tanah.daily929.dev.parasha.TiqqunDivision
import com.tanah.daily929.dev.parasha.selectTiqqunDivision
import com.tanah.daily929.dev.parasha.specialDayScrollTitle
import kotlin.math.roundToInt
import kotlinx.coroutines.CoroutineScope

private data class TiqqunDivisionPresentation(
    val activeDivision: TiqqunDivision?,
    val ink: TiqqunInk,
    val presentedTorah: List<TiqqunTorahScrollData>,
)

private data class TiqqunViewport(
    val isWide: Boolean,
    val view: TiqqunView,
    val availableWidth: Dp,
    val page: TiqqunPageSize,
    val style: TiqqunPageStyle,
    val metrics: TiqqunMetrics,
)

private data class TiqqunVerticalScroll(
    val state: ScrollState,
    val startRow: Int,
    val initialStartScroll: Int,
)

private data class TiqqunContinuityPresentation(
    val continuity: TiqqunContinuityController,
    val torahSurfaces: List<TiqqunTorahSurface>,
    val environment: TiqqunScrollEnvironment,
)

private data class TiqqunScrollFrameInput(
    val state: TiqqunState,
    val content: TiqqunReadingContent,
    val context: TiqqunReadingContext,
    val divisionPresentation: TiqqunDivisionPresentation,
    val torahPagers: Map<String, PagerState>,
    val scope: CoroutineScope,
    val registry: TiqqunSurfaceRegistry,
    val chosenHaftarahId: String?,
    val onSelectHaftarah: (String) -> Unit,
    val onSelectDivision: (String) -> Unit,
)

private data class TiqqunScrollRuntimePresentation(
    val continuity: TiqqunContinuityPresentation,
    val haftarah: TiqqunHaftarahPresentation?,
    val actions: TiqqunReaderActionSet,
    val shownHaftarah: HaftarahScroll?,
)

/** The physical Torah and Haftarah scrolls of one weekly or special reading. */
@Composable
internal fun TiqqunScrolls(
    state: TiqqunState,
    content: TiqqunReadingContent,
    context: TiqqunReadingContext,
) {
    val scope = rememberCoroutineScope()
    val registry = remember { TiqqunSurfaceRegistry() }
    var chosenHaftarahId by remember { mutableStateOf<String?>(null) }
    var chosenDivisionId by remember { mutableStateOf<String?>(null) }
    val divisionPresentation = rememberTiqqunDivisionPresentation(state, content, context, chosenDivisionId)
    val input = TiqqunScrollFrameInput(
        state = state,
        content = content,
        context = context,
        divisionPresentation = divisionPresentation,
        torahPagers = rememberTorahPagers(state.torahScrolls.filter { it.columns.isNotEmpty() }),
        scope = scope,
        registry = registry,
        chosenHaftarahId = chosenHaftarahId,
        onSelectHaftarah = { chosenHaftarahId = it },
        onSelectDivision = { chosenDivisionId = it },
    )
    BoxWithConstraints(Modifier.fillMaxSize()) {
        TiqqunScrollFrame(input)
    }
}

@Composable
private fun BoxWithConstraintsScope.TiqqunScrollFrame(input: TiqqunScrollFrameInput) {
    val viewport = rememberTiqqunViewport(maxWidth, input.state, input.divisionPresentation.ink)
    val vertical = rememberTiqqunVerticalScroll(
        input.divisionPresentation.presentedTorah.firstOrNull(),
        viewport.metrics,
    )
    var pendingPlace by remember { mutableStateOf<TiqqunHeldPlace?>(null) }
    val runtime = tiqqunRuntimePresentation(input, viewport, vertical) { pendingPlace = it }
    var initialDivisionAlignmentPending by remember {
        mutableStateOf(
            input.divisionPresentation.activeDivision != null &&
                input.divisionPresentation.presentedTorah.isNotEmpty(),
        )
    }
    val firstTorah = input.divisionPresentation.presentedTorah.firstOrNull()

    LaunchedEffect(
        input.registry.divisionHeaderHeightPx,
        firstTorah?.let { input.registry.torahTitleHeights[it.surfaceId] },
    ) {
        if (!initialDivisionAlignmentPending || firstTorah == null) return@LaunchedEffect
        if (input.registry.divisionHeaderHeightPx == 0) return@LaunchedEffect
        if (firstTorah.title != null && !input.registry.torahTitleHeights.containsKey(firstTorah.surfaceId)) {
            return@LaunchedEffect
        }
        // The division header and scroll title are measured only after the first
        // layout. Add their height once so the opening row lands exactly where
        // it does in a weekly parasha, then leave later scrolling to the reader.
        vertical.state.scrollTo(
            vertical.initialStartScroll +
                runtime.continuity.continuity.contentTop(firstTorah.surfaceId).roundToInt(),
        )
        initialDivisionAlignmentPending = false
    }

    LaunchedEffect(
        viewport.view,
        viewport.page.width,
        viewport.page.height,
        input.divisionPresentation.activeDivision?.id,
    ) {
        val place = pendingPlace ?: return@LaunchedEffect
        // The new view's content height is final after its first frame;
        // scrolling earlier can clamp against the previous height.
        withFrameNanos { }
        runtime.continuity.continuity.restore(place)
        pendingPlace = null
    }

    TiqqunScrollsContent(input, viewport, runtime) { divisionId ->
        if (divisionId != input.divisionPresentation.activeDivision?.id) {
            pendingPlace = runtime.continuity.continuity.capturePlace(runtime.shownHaftarah)
        }
        input.onSelectDivision(divisionId)
    }
}

private fun tiqqunRuntimePresentation(
    input: TiqqunScrollFrameInput,
    viewport: TiqqunViewport,
    vertical: TiqqunVerticalScroll,
    onHoldPlace: (TiqqunHeldPlace?) -> Unit,
): TiqqunScrollRuntimePresentation {
    val shownHaftarah = findShownHaftarah(input.state, input.chosenHaftarahId, input.context.haftaraCustom)
    val haftarahRowCount = shownHaftarah?.columns?.maxOfOrNull { it.rows.size } ?: 0
    val activeHaftarahStyle = haftarahStyle(
        viewport.availableWidth, viewport.view, haftarahRowCount, input.divisionPresentation.ink,
    )
    val continuity = tiqqunContinuityPresentation(input, vertical, viewport.metrics, onHoldPlace)
    val haftarah = tiqqunHaftarahPresentation(
        scrolls = input.state.haftarahScrolls,
        active = shownHaftarah,
        rowCount = haftarahRowCount,
        style = activeHaftarahStyle,
        contentTop = { shownHaftarah?.let { continuity.continuity.contentTop(it.reading.id) } ?: 0f },
    )
    val actions = TiqqunReaderNavigation(
        scope = input.scope,
        scroll = vertical.state,
        continuity = continuity.continuity,
        presentedTorah = input.divisionPresentation.presentedTorah,
        torahPagers = input.torahPagers,
    ).actionSet(
        shownHaftarah = shownHaftarah,
        startRow = vertical.startRow,
        startLabel = input.content.startLabel,
        onHoldPlace = onHoldPlace,
        onSelectHaftarah = input.onSelectHaftarah,
    )
    return TiqqunScrollRuntimePresentation(continuity, haftarah, actions, shownHaftarah)
}

@Composable
private fun TiqqunScrollsContent(
    input: TiqqunScrollFrameInput,
    viewport: TiqqunViewport,
    runtime: TiqqunScrollRuntimePresentation,
    onSelectDivision: (String) -> Unit,
) {
    TiqqunScrollContent(
        torah = TiqqunTorahPresentation(
            runtime.continuity.torahSurfaces,
            viewport.style,
            viewport.isWide,
        ),
        haftarah = runtime.haftarah,
        environment = runtime.continuity.environment,
        actions = runtime.actions.scrollActions,
        headerContent = tiqqunDivisionHeaderContent(
            activeDivision = input.divisionPresentation.activeDivision,
            divisions = input.content.divisions,
            perekCatalog = input.context.perekCatalog,
            showHaftarahLink = input.state.haftarahScrolls.isNotEmpty(),
            actions = TiqqunDivisionActions(
                onSelectDivision = onSelectDivision,
                onOpenAliyah = runtime.actions.openAliyah,
                onOpenHaftarah = runtime.actions.openHaftarah,
            ),
        ),
    )
}

@Composable
private fun rememberTiqqunDivisionPresentation(
    state: TiqqunState,
    content: TiqqunReadingContent,
    context: TiqqunReadingContext,
    chosenDivisionId: String?,
): TiqqunDivisionPresentation {
    val activeDivision = selectTiqqunDivision(content.divisions, chosenDivisionId, content.divisionCustom)
    val notes = remember(content.regularNotes, activeDivision, context.perekCatalog) {
        when {
            activeDivision != null -> TiqqunMarginNotes.forDivision(activeDivision) { perekId ->
                context.perekCatalog?.getPerek(perekId)?.perekNumber
            }
            else -> content.regularNotes ?: TiqqunMarginNotes.empty { perekId ->
                context.perekCatalog?.getPerek(perekId)?.perekNumber
            }
        }
    }
    val ink = remember(content.inputs, notes) { TiqqunInk(content.inputs, notes) }
    val availableTorah = state.torahScrolls.filter { it.columns.isNotEmpty() }
    val scrollsInUse = activeDivision?.aliyot?.mapNotNull { it.scroll }?.distinct()
    val renderedTorah = if (scrollsInUse == null) {
        availableTorah
    } else {
        availableTorah.filter { it.scrollIndex in scrollsInUse }
    }
    val presentedTorah = renderedTorah.map { data ->
        if (activeDivision == null) {
            data
        } else {
            TiqqunTorahScrollData(
                surfaceId = data.surfaceId,
                ranges = data.ranges,
                title = specialDayScrollTitle(
                    data.scrollIndex,
                    scrollsInUse.orEmpty(),
                    content.scrollTitleOffset,
                ),
                scrollIndex = data.scrollIndex,
                columns = data.columns,
            )
        }
    }
    return TiqqunDivisionPresentation(activeDivision, ink, presentedTorah)
}

@Composable
private fun rememberTorahPagers(scrolls: List<TiqqunTorahScrollData>): Map<String, PagerState> {
    val torahPagers = mutableMapOf<String, PagerState>()
    for (torah in scrolls) {
        key(torah.surfaceId) {
            torahPagers[torah.surfaceId] = rememberPagerState { torah.columns.size }
        }
    }
    return torahPagers
}

@Composable
private fun rememberTiqqunViewport(maxWidth: Dp, state: TiqqunState, ink: TiqqunInk): TiqqunViewport {
    val isWide = maxWidth >= BOTH_SIDES_MIN_WIDTH_DP.dp
    val view = if (!isWide && state.view == TiqqunView.BOTH) TiqqunView.SCROLL else state.view
    val availableWidth = maxWidth - (TIQQUN_ROLLER_WIDTH_DP * 2).dp
    val page = tiqqunPageSize(availableWidth, view)
    val style = rememberTiqqunStyle(view, page, ink)
    val metrics = tiqqunMetrics(page, LocalDensity.current)
    return TiqqunViewport(isWide, view, availableWidth, page, style, metrics)
}

@Composable
private fun rememberTiqqunVerticalScroll(
    firstTorah: TiqqunTorahScrollData?,
    metrics: TiqqunMetrics,
): TiqqunVerticalScroll {
    val startRow = remember(firstTorah?.columns) { tiqqunUnitStartRow(firstTorah?.columns?.firstOrNull()) }
    val initialStartScroll = metrics.geometry(TIQQUN_ROWS_PER_COLUMN).scrollValue(
        TiqqunRowPlace(columnIndex = 0, rowIndex = startRow, rowViewportOffset = 0f),
    )
    return TiqqunVerticalScroll(rememberScrollState(initial = initialStartScroll), startRow, initialStartScroll)
}

private fun tiqqunContinuityPresentation(
    input: TiqqunScrollFrameInput,
    vertical: TiqqunVerticalScroll,
    metrics: TiqqunMetrics,
    onHoldPlace: (TiqqunHeldPlace?) -> Unit,
): TiqqunContinuityPresentation {
    val presentedTorah = input.divisionPresentation.presentedTorah
    val torahPagers = input.torahPagers
    val scroll = vertical.state
    val registry = input.registry
    val continuity = TiqqunContinuityController(
        presentedTorah, input.state.haftarahScrolls, torahPagers, scroll, registry, metrics,
    )
    val torahSurfaces = presentedTorah.mapNotNull { torah ->
        torahPagers[torah.surfaceId]?.let { pager ->
            TiqqunTorahSurface(torah, pager) { continuity.contentTop(torah.surfaceId) }
        }
    }
    val environment = TiqqunScrollEnvironment(
        state = input.state,
        scroll = scroll,
        registry = registry,
        perekCatalog = input.context.perekCatalog,
        onHoldPlace = { surfaceId, columnIndex, rowIndex, rowCount ->
            onHoldPlace(continuity.holdPlace(surfaceId, columnIndex, rowIndex, rowCount))
        },
    )
    return TiqqunContinuityPresentation(continuity, torahSurfaces, environment)
}
