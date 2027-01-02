package com.tanah.daily929.dev.shell.parasha

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.PageSize
import androidx.compose.foundation.pager.PagerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.calendar.Gematria
import com.tanah.daily929.dev.parasha.ScrollColumn
import com.tanah.daily929.dev.shell.automationResourceId
import com.tanah.daily929.dev.shell.theme.AlHeperekFace
import kotlin.math.ceil
import kotlin.math.floor
import kotlinx.coroutines.launch
import com.tanah.daily929.dev.catalog.PerekCatalog

private data class TiqqunVisibleRows(val first: Int, val last: Int)

/** Reader state and shared scroll wiring every parchment surface uses. */
internal class TiqqunScrollEnvironment(
    val state: TiqqunState,
    val scroll: ScrollState,
    val registry: TiqqunSurfaceRegistry,
    val perekCatalog: PerekCatalog?,
    val onHoldPlace: (surfaceId: String, columnIndex: Int, rowIndex: Int, rowCount: Int) -> Unit,
)

/** One surface's pager together with the shared wiring it scrolls in. */
internal class TiqqunScrollRuntime(
    val state: TiqqunState,
    val pager: PagerState,
    val scroll: ScrollState,
    val registry: TiqqunSurfaceRegistry,
    val onHoldPlace: (surfaceId: String, columnIndex: Int, rowIndex: Int, rowCount: Int) -> Unit,
)

/** Attaches one surface pager to the shared vertical-scroll environment. */
internal fun TiqqunScrollEnvironment.runtime(pager: PagerState) =
    TiqqunScrollRuntime(state, pager, scroll, registry, onHoldPlace)

/** One moving parchment between its two rolling controls. */
@Composable
internal fun TiqqunScrollStage(
    spec: TiqqunScrollSurfaceSpec,
    style: TiqqunPageStyle,
    runtime: TiqqunScrollRuntime,
) {
    val pager = runtime.pager
    DisposableEffect(runtime.registry, spec.surfaceId, pager) {
        runtime.registry.pagers[spec.surfaceId] = pager
        onDispose {
            if (runtime.registry.pagers[spec.surfaceId] === pager) {
                runtime.registry.pagers.remove(spec.surfaceId)
            }
        }
    }
    val scope = rememberCoroutineScope()
    Row(Modifier.fillMaxWidth()) {
        val height = style.page.height + (TIQQUN_HANDLE_DP * 2).dp
        val openIndex = pager.currentPage.coerceIn(0, spec.columns.lastIndex)
        val open = spec.columns[openIndex].number
        val roller = Modifier.width(TIQQUN_ROLLER_WIDTH_DP.dp).height(height)
        val woundBefore = if (spec.trackTorahWinding) (open - 1f) / TORAH_COLUMNS else HAFTARAH_ROLL_SHARE
        val woundAfter = if (spec.trackTorahWinding) (TORAH_COLUMNS - open) / TORAH_COLUMNS else HAFTARAH_ROLL_SHARE
        TiqqunRoller(woundBefore, runtime.state.casing, COPY_PREVIOUS, roller) {
            scope.launch { pager.animateScrollToPage((pager.currentPage - 1).coerceAtLeast(0)) }
        }
        TiqqunParchment(
            spec = spec,
            style = style,
            runtime = runtime,
            modifier = Modifier.weight(1f),
        )
        TiqqunRoller(woundAfter, runtime.state.casing, COPY_NEXT, roller) {
            scope.launch { pager.animateScrollToPage((pager.currentPage + 1).coerceAtMost(spec.columns.lastIndex)) }
        }
    }
}

@Composable
private fun TiqqunParchment(
    spec: TiqqunScrollSurfaceSpec,
    style: TiqqunPageStyle,
    runtime: TiqqunScrollRuntime,
    modifier: Modifier,
) {
    val context = LocalContext.current
    val inputs = style.inputs
    val typeface = remember(context) { AlHeperekFace.Regular.load(context) }
    val painter = remember(inputs, typeface, spec.columns) { TiqqunColumnPainter(inputs, typeface) }
    val density = LocalDensity.current
    val handle = with(density) { TIQQUN_HANDLE_DP.dp.toPx() }
    val letter = with(density) { style.page.letterSize.toPx() }
    val rowHeight = letter * TIQQUN_ROW_HEIGHT_EMS
    val topMargin = letter * TOP_MARGIN_EMS
    val sharedScroll = runtime.scroll
    val visibleRows = remember(sharedScroll, handle, rowHeight, topMargin, spec.surfaceId, spec.rowCount) {
        derivedStateOf {
            val viewport = sharedScroll.viewportSize.toFloat()
            val localScroll = sharedScroll.value - spec.contentTop()
            val top = localScroll - handle
            val bottom = top + viewport
            val first = floor((top - topMargin) / rowHeight).toInt() - VISIBLE_ROW_OVERSCAN
            val last = ceil((bottom - topMargin) / rowHeight).toInt() - 1 + VISIBLE_ROW_OVERSCAN
            TiqqunVisibleRows(first.coerceAtLeast(0), last.coerceAtMost(spec.rowCount - 1))
        }
    }
    HorizontalPager(
        state = runtime.pager,
        pageSize = PageSize.Fixed(style.page.width),
        modifier = modifier.padding(vertical = TIQQUN_HANDLE_DP.dp).height(style.page.height)
            .background(Color(TIQQUN_PARCHMENT)).automationResourceId(spec.automation.parchmentResourceId),
    ) { index ->
        val column = spec.columns[index]
        val columnLabel = remember(column, spec.automation.spokenLabel) {
            tiqqunColumnSpokenLabel(column, spec.automation.spokenLabel)
        }
        val peekedRow = runtime.state.peekedRow?.takeIf {
            it.surfaceId == spec.surfaceId && it.columnNumber == column.number
        }?.rowIndex
        Box(Modifier.fillMaxSize()) {
            Canvas(Modifier.fillMaxSize().semantics { contentDescription = columnLabel }) {
                val rows = visibleRows.value
                drawColumn(painter, column, style, rows.first..rows.last, peekedRow)
            }
            TiqqunRowOverlay(column, style, peekedRow, spec.automation.rowResourcePrefix) { rowIndex ->
                if (style.view == TiqqunView.SCROLL) {
                    runtime.state.togglePeek(spec.surfaceId, spec.columns[index].number, rowIndex)
                } else {
                    runtime.onHoldPlace(spec.surfaceId, index, rowIndex, spec.columns[index].rows.size)
                    runtime.state.toggleText()
                }
            }
        }
    }
}

private fun DrawScope.drawColumn(
    painter: TiqqunColumnPainter,
    column: ScrollColumn,
    style: TiqqunPageStyle,
    visibleRows: IntRange,
    peekedRow: Int?,
) {
    val view = style.view
    val letter = style.page.letterSize.toPx()
    val note = NOTE_MARGIN_DP.dp.toPx()
    val frames = tiqqunColumnFrames(view, size.width, letter, note)
    drawIntoCanvas { canvas ->
        val native = canvas.nativeCanvas
        frames.pointed?.let { frame ->
            painter.draw(native, column, TiqqunSide.POINTED, frame, visibleRows)
            painter.drawMargin(
                native,
                column,
                frame,
                TiqqunMargin(style.notes, NOTE_SIZE_DP.dp.toPx(), note),
                visibleRows,
            )
        }
        frames.written?.let { frame -> painter.draw(native, column, TiqqunSide.WRITTEN, frame, visibleRows) }
    }
    val peek = peekedRow
    if (view == TiqqunView.SCROLL && peek != null && peek in visibleRows) {
        frames.written?.let { frame ->
            drawTiqqunPeekBacking(frame, peek)
            drawIntoCanvas { canvas ->
                painter.draw(canvas.nativeCanvas, column, TiqqunSide.POINTED, frame, peek..peek)
            }
        }
    }
    if (column.number % COLUMNS_PER_SHEET == 0) {
        val stitch = SEAM_STITCH_DP.dp.toPx()
        drawLine(seamShade, Offset(stitch / 2, 0f), Offset(stitch / 2, size.height), stitch / 2)
        drawLine(
            Color.White, Offset(stitch / 2, 0f), Offset(stitch / 2, size.height), stitch / SEAM_THREAD,
            pathEffect = PathEffect.dashPathEffect(floatArrayOf(stitch, stitch)),
        )
    }
}

/** The column label a screen reader can announce before walking its rows. */
internal fun tiqqunColumnSpokenLabel(column: ScrollColumn, scrollLabel: String? = null): String {
    val columnLabel = "עמוד ${Gematria.toLetters(column.number)}."
    return if (scrollLabel == null) columnLabel else "$scrollLabel, $columnLabel"
}

private const val COPY_PREVIOUS = "גלילה לעמוד הקודם"
private const val COPY_NEXT = "גלילה לעמוד הבא"
private const val TORAH_COLUMNS = 245f
private const val HAFTARAH_ROLL_SHARE = 0.3f
private const val VISIBLE_ROW_OVERSCAN = 2
private const val COLUMNS_PER_SHEET = 4
private const val NOTE_SIZE_DP = 10
private const val SEAM_STITCH_DP = 6
private const val SEAM_THREAD = 4
private val seamShade = Color(0x73462C0C)
