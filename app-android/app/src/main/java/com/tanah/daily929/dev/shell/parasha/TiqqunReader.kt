package com.tanah.daily929.dev.shell.parasha

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.parasha.HaftarahScroll
import com.tanah.daily929.dev.parasha.MinhagPreferences
import com.tanah.daily929.dev.parasha.ParashaUnit
import com.tanah.daily929.dev.reader.text.PasukDisplayInputs
import kotlinx.coroutines.launch

/** How the words and the margin notes are displayed. */
internal class TiqqunInk(val inputs: PasukDisplayInputs, val notes: TiqqunMarginNotes)

/** Reader custom and reference data needed beyond the drawn Torah ink. */
internal class TiqqunReadingContext(val haftaraCustom: String, val perekCatalog: PerekCatalog?)

/** Builds the ink of one parasha from its aliyot and the reader's display settings. */
@Composable
internal fun rememberTiqqunInk(unit: ParashaUnit, data: ParashaReaderData, display: ParashaDisplay): TiqqunInk =
    remember(unit, data.aliyahCustom, display.inputs, display.perekCatalog) {
        val notes = TiqqunMarginNotes(unit.aliyahLayers, data.aliyahCustom) { perekId ->
            display.perekCatalog?.getPerek(perekId)?.perekNumber
        }
        TiqqunInk(display.inputs, notes)
    }

/** The immutable drawing inputs shared by every page of one view. */
internal class TiqqunPageStyle(
    val view: TiqqunView,
    val page: TiqqunPageSize,
    val inputs: PasukDisplayInputs,
    val notes: TiqqunMarginNotes,
)

/** Pixel measurements shared by row continuity and the physical scroll stages. */
internal class TiqqunMetrics(
    val handle: Float,
    val rowHeight: Float,
    val topMargin: Float,
    val torahStageHeight: Float,
) {
    fun geometry(rowCount: Int) = TiqqunRowGeometry(handle, topMargin, rowHeight, rowCount)
}

/** The open parasha as a Sefer Torah with its Haftarah scroll beneath it. */
@Composable
internal fun TiqqunReader(
    unitId: Int,
    state: TiqqunState,
    ink: TiqqunInk,
    context: TiqqunReadingContext,
    modifier: Modifier,
) {
    Box(modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
        when {
            state.unitId != unitId -> CircularProgressIndicator()
            state.columns.isEmpty() -> Text(COPY_UNAVAILABLE)
            else -> key(unitId) { TiqqunScrolls(state, ink, context) }
        }
    }
}

@Composable
private fun TiqqunScrolls(
    state: TiqqunState,
    ink: TiqqunInk,
    context: TiqqunReadingContext,
) {
    val columns = state.columns
    val torahPager = rememberPagerState { columns.size }
    val scope = rememberCoroutineScope()
    val registry = remember { TiqqunSurfaceRegistry() }
    var chosenHaftarahId by remember { mutableStateOf<String?>(null) }
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val isWide = maxWidth >= BOTH_SIDES_MIN_WIDTH_DP.dp
        val view = if (!isWide && state.view == TiqqunView.BOTH) TiqqunView.SCROLL else state.view
        val availableWidth = maxWidth - (TIQQUN_ROLLER_WIDTH_DP * 2).dp
        val torahPage = tiqqunPageSize(availableWidth, view)
        val torahStyle = rememberTiqqunStyle(view, torahPage, ink)
        val metrics = tiqqunMetrics(torahPage, LocalDensity.current)
        val startRow = remember(columns) { tiqqunUnitStartRow(columns.firstOrNull()) }
        val startPlace = TiqqunRowPlace(columnIndex = 0, rowIndex = startRow, rowViewportOffset = 0f)
        val startScroll = metrics.geometry(TIQQUN_ROWS_PER_COLUMN).scrollValue(startPlace)
        val scroll = rememberScrollState(initial = startScroll)
        var pendingPlace by remember { mutableStateOf<TiqqunHeldPlace?>(null) }
        val shownHaftarah = findShownHaftarah(state, chosenHaftarahId, context.haftaraCustom)
        val haftarahRowCount = shownHaftarah?.columns?.maxOfOrNull { it.rows.size } ?: 0
        val activeHaftarahStyle = haftarahStyle(availableWidth, view, haftarahRowCount, ink)
        val continuity = TiqqunContinuityController(
            columns, state.haftarahScrolls, torahPager, scroll, registry, metrics,
        )
        val environment = TiqqunScrollEnvironment(state, scroll, registry) {
            surfaceId, columnIndex, rowIndex, rowCount ->
            pendingPlace = continuity.holdPlace(surfaceId, columnIndex, rowIndex, rowCount)
        }
        val haftarahPresentation = tiqqunHaftarahPresentation(
            scrolls = state.haftarahScrolls,
            active = shownHaftarah,
            rowCount = haftarahRowCount,
            style = activeHaftarahStyle,
            contentTop = shownHaftarah?.let { continuity.contentTop(it.reading.id) } ?: 0f,
        )
        val actions = TiqqunScrollActions(
            onSelectHaftarah = { chosenHaftarahId = it },
            onBeforeViewChange = { pendingPlace = continuity.capturePlace(shownHaftarah) },
            onToStart = {
                scope.launch {
                    torahPager.animateScrollToPage(0)
                    scroll.animateScrollTo(startScroll)
                }
            },
        )

        LaunchedEffect(view, torahPage.width, torahPage.height) {
            val place = pendingPlace ?: return@LaunchedEffect
            // The new view's content height is final after its first frame;
            // scrolling earlier can clamp against the previous height.
            withFrameNanos { }
            continuity.restore(place)
            pendingPlace = null
        }

        TiqqunScrollContent(
            torah = TiqqunTorahPresentation(columns, torahPager, torahStyle, isWide),
            haftarah = haftarahPresentation,
            environment = environment,
            actions = actions,
            perekCatalog = context.perekCatalog,
        )
    }
}

@Composable
private fun rememberTiqqunStyle(view: TiqqunView, page: TiqqunPageSize, ink: TiqqunInk) =
    remember(view, page.width, page.height, page.letterSize, ink.inputs, ink.notes) {
        TiqqunPageStyle(view, page, ink.inputs, ink.notes)
    }

private fun tiqqunHaftarahPresentation(
    scrolls: List<HaftarahScroll>,
    active: HaftarahScroll?,
    rowCount: Int,
    style: TiqqunPageStyle?,
    contentTop: Float,
): TiqqunHaftarahPresentation? {
    if (active == null || rowCount <= 0 || style == null) return null
    return TiqqunHaftarahPresentation(scrolls, active, rowCount, contentTop, style)
}

private fun tiqqunMetrics(page: TiqqunPageSize, density: Density): TiqqunMetrics {
    val handle = with(density) { TIQQUN_HANDLE_DP.dp.toPx() }
    val letter = with(density) { page.letterSize.toPx() }
    return TiqqunMetrics(
        handle = handle,
        rowHeight = letter * TIQQUN_ROW_HEIGHT_EMS,
        topMargin = letter * TOP_MARGIN_EMS,
        torahStageHeight = with(density) { page.height.toPx() } + handle * 2,
    )
}

private fun findShownHaftarah(state: TiqqunState, chosenId: String?, custom: String): HaftarahScroll? {
    val ids = state.haftarahScrolls.map { it.reading.id }
    val selectedId = MinhagPreferences.selectedHaftarahScrollId(ids, chosenId, custom)
    return state.haftarahScrolls.firstOrNull { it.reading.id == selectedId }
}

private fun haftarahStyle(
    availableWidth: Dp,
    view: TiqqunView,
    rowCount: Int,
    ink: TiqqunInk,
): TiqqunPageStyle? {
    if (rowCount <= 0) return null
    val page = tiqqunPageSize(availableWidth, view, rowCount)
    return TiqqunPageStyle(view, page, ink.inputs, ink.notes)
}

/** Size of one column's page, shared by every column so that turning never moves the rows. */
internal class TiqqunPageSize(val width: Dp, val height: Dp, val letterSize: Dp)

/** Fits a column of [rowCount] rows to [available] width, up to the largest letter. */
internal fun tiqqunPageSize(
    available: Dp,
    view: TiqqunView,
    rowCount: Int = TIQQUN_ROWS_PER_COLUMN,
): TiqqunPageSize {
    val ems = if (view == TiqqunView.BOTH) TIQQUN_COLUMN_EMS * 2 + SIDE_GAP_EMS else TIQQUN_COLUMN_EMS
    val margins = (NOTE_MARGIN_DP + END_MARGIN_DP).dp
    val letter = ((available - margins) / ems).coerceIn(MIN_LETTER_DP.dp, MAX_LETTER_DP.dp)
    val rows = rowCount * TIQQUN_ROW_HEIGHT_EMS + TOP_MARGIN_EMS + BOTTOM_MARGIN_EMS
    return TiqqunPageSize(width = letter * ems + margins, height = letter * rows, letterSize = letter)
}

internal const val TIQQUN_ROLLER_WIDTH_DP = 28
private const val COPY_UNAVAILABLE = "פריסת ספר התורה אינה זמינה"
private const val BOTH_SIDES_MIN_WIDTH_DP = 600
private const val END_MARGIN_DP = 12
private const val MIN_LETTER_DP = 8
private const val MAX_LETTER_DP = 25
private const val BOTTOM_MARGIN_EMS = 2.4f
