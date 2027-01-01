package com.tanah.daily929.dev.shell.parasha

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.PageSize
import androidx.compose.foundation.pager.PagerState
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.calendar.Gematria
import com.tanah.daily929.dev.parasha.ParashaUnit
import com.tanah.daily929.dev.parasha.ScrollColumn
import com.tanah.daily929.dev.reader.text.PasukDisplayInputs
import com.tanah.daily929.dev.shell.automationResourceId
import com.tanah.daily929.dev.shell.theme.AlHeperekFace
import kotlin.math.ceil
import kotlin.math.floor
import kotlinx.coroutines.launch

/** How the words and the margin notes are displayed. */
internal class TiqqunInk(val inputs: PasukDisplayInputs, val notes: TiqqunMarginNotes)

/** Builds the ink of one parasha from its aliyot and the reader's display settings. */
@Composable
internal fun rememberTiqqunInk(unit: ParashaUnit, data: ParashaReaderData, display: ParashaDisplay): TiqqunInk =
    remember(unit, data.aliyahCustom, display.inputs, display.perekCatalog) {
        val notes = TiqqunMarginNotes(unit.aliyahLayers, data.aliyahCustom) { perekId ->
            display.perekCatalog?.getPerek(perekId)?.perekNumber
        }
        TiqqunInk(display.inputs, notes)
    }

private class TiqqunPageStyle(
    val view: TiqqunView,
    val page: TiqqunPageSize,
    val inputs: PasukDisplayInputs,
    val notes: TiqqunMarginNotes,
)

private data class TiqqunVisibleRows(val first: Int, val last: Int)

/** The open parasha as a Sefer Torah: its columns on parchment between the two rolls. */
@Composable
internal fun TiqqunReader(unitId: Int, state: TiqqunState, ink: TiqqunInk, modifier: Modifier) {
    Box(modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
        when {
            state.unitId != unitId -> CircularProgressIndicator()
            state.columns.isEmpty() -> Text(COPY_UNAVAILABLE)
            else -> key(unitId) { TiqqunScroll(state, ink) }
        }
    }
}

@Composable
private fun TiqqunScroll(state: TiqqunState, ink: TiqqunInk) {
    val columns = state.columns
    val pager = rememberPagerState { columns.size }
    val scroll = rememberScrollState()
    val scope = rememberCoroutineScope()
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val isWide = maxWidth >= BOTH_SIDES_MIN_WIDTH_DP.dp
        val view = if (!isWide && state.view == TiqqunView.BOTH) TiqqunView.SCROLL else state.view
        val page = tiqqunPageSize(maxWidth - (ROLLER_WIDTH_DP * 2).dp, view)
        val style = remember(view, page.width, page.height, page.letterSize, ink.inputs, ink.notes) {
            TiqqunPageStyle(view, page, ink.inputs, ink.notes)
        }
        CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
            Column(Modifier.fillMaxSize()) {
                TiqqunToolbar(state, view, isWide) {
                    scope.launch {
                        scroll.animateScrollTo(0)
                        pager.animateScrollToPage(0)
                    }
                }
                Row(Modifier.fillMaxSize().background(tableColor).verticalScroll(scroll)) {
                    val height = page.height + (TIQQUN_HANDLE_DP * 2).dp
                    val open = columns[pager.currentPage].number
                    val roller = Modifier.width(ROLLER_WIDTH_DP.dp).height(height)
                    TiqqunRollerControl((open - 1f) / TORAH_COLUMNS, state, COPY_PREVIOUS, roller) {
                        scope.launch { pager.animateScrollToPage((pager.currentPage - 1).coerceAtLeast(0)) }
                    }
                    TiqqunParchment(state, style, pager, scroll, Modifier.weight(1f))
                    TiqqunRollerControl((TORAH_COLUMNS - open) / TORAH_COLUMNS, state, COPY_NEXT, roller) {
                        scope.launch {
                            pager.animateScrollToPage((pager.currentPage + 1).coerceAtMost(columns.lastIndex))
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun TiqqunRollerControl(
    wound: Float,
    state: TiqqunState,
    label: String,
    modifier: Modifier,
    onRoll: () -> Unit,
) {
    TiqqunRoller(wound, state.casing, label, modifier, onRoll)
}

@Composable
private fun TiqqunToolbar(state: TiqqunState, view: TiqqunView, isWide: Boolean, onToStart: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp)
            .automationResourceId("TiqqunToolbar"),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        for (option in TiqqunView.entries.filter { isWide || it != TiqqunView.BOTH }) {
            TiqqunChip(option.label, option == view) { state.view = option }
        }
        for (option in TiqqunCasing.entries) {
            TiqqunChip(option.label, option == state.casing, Modifier.automationResourceId(option.automationId)) {
                state.choose(option)
            }
        }
        TextButton(onClick = onToStart, modifier = Modifier.heightIn(min = TOUCH_TARGET_DP.dp)) { Text(COPY_TO_START) }
    }
}

@Composable
private fun TiqqunChip(label: String, selected: Boolean, modifier: Modifier = Modifier, onClick: () -> Unit) {
    FilterChip(selected, onClick, { Text(label) }, modifier.heightIn(min = TOUCH_TARGET_DP.dp))
}

@Composable
private fun TiqqunParchment(
    state: TiqqunState,
    style: TiqqunPageStyle,
    pager: PagerState,
    scroll: ScrollState,
    modifier: Modifier,
) {
    val context = LocalContext.current
    val inputs = style.inputs
    val typeface = remember(context) { AlHeperekFace.Regular.load(context) }
    val painter = remember(inputs, typeface, state.columns) { TiqqunColumnPainter(inputs, typeface) }
    val density = LocalDensity.current
    val handle = with(density) { TIQQUN_HANDLE_DP.dp.toPx() }
    val letter = with(density) { style.page.letterSize.toPx() }
    val rowHeight = letter * TIQQUN_ROW_HEIGHT_EMS
    val topMargin = letter * TOP_MARGIN_EMS
    val visibleRows = remember(scroll, handle, rowHeight, topMargin) {
        derivedStateOf {
            val viewport = scroll.viewportSize.toFloat()
            val top = scroll.value - handle
            val bottom = top + viewport
            val first = floor((top - topMargin) / rowHeight).toInt() - VISIBLE_ROW_OVERSCAN
            val last = ceil((bottom - topMargin) / rowHeight).toInt() - 1 + VISIBLE_ROW_OVERSCAN
            TiqqunVisibleRows(first.coerceAtLeast(0), last.coerceAtMost(ROWS_PER_COLUMN - 1))
        }
    }
    HorizontalPager(
        state = pager,
        pageSize = PageSize.Fixed(style.page.width),
        modifier = modifier.padding(vertical = TIQQUN_HANDLE_DP.dp).height(style.page.height)
            .background(Color(TIQQUN_PARCHMENT)).automationResourceId("TiqqunParchment"),
    ) { index ->
        val column = state.columns[index]
        val spoken = remember(column, inputs) { tiqqunSpokenText(column, inputs) }
        Canvas(
            Modifier.fillMaxSize()
                .clickable(onClickLabel = COPY_TOGGLE, onClick = state::toggleText)
                .semantics { contentDescription = spoken },
        ) {
            val rows = visibleRows.value
            drawColumn(painter, column, style, rows.first..rows.last)
        }
    }
}

private fun DrawScope.drawColumn(
    painter: TiqqunColumnPainter,
    column: ScrollColumn,
    style: TiqqunPageStyle,
    visibleRows: IntRange,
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
    if (column.number % COLUMNS_PER_SHEET == 0) {
        val stitch = SEAM_STITCH_DP.dp.toPx()
        drawLine(seamShade, Offset(stitch / 2, 0f), Offset(stitch / 2, size.height), stitch / 2)
        drawLine(
            Color.White, Offset(stitch / 2, 0f), Offset(stitch / 2, size.height), stitch / SEAM_THREAD,
            pathEffect = PathEffect.dashPathEffect(floatArrayOf(stitch, stitch)),
        )
    }
}

/** Size of one column's page, shared by every column so that turning never moves the rows. */
internal class TiqqunPageSize(val width: Dp, val height: Dp, val letterSize: Dp)

/** Fits a whole column to [available] width, up to the largest letter; wider screens show more columns. */
internal fun tiqqunPageSize(available: Dp, view: TiqqunView): TiqqunPageSize {
    val ems = if (view == TiqqunView.BOTH) TIQQUN_COLUMN_EMS * 2 + SIDE_GAP_EMS else TIQQUN_COLUMN_EMS
    val margins = (NOTE_MARGIN_DP + END_MARGIN_DP).dp
    val letter = ((available - margins) / ems).coerceIn(MIN_LETTER_DP.dp, MAX_LETTER_DP.dp)
    val rows = ROWS_PER_COLUMN * TIQQUN_ROW_HEIGHT_EMS + TOP_MARGIN_EMS + BOTTOM_MARGIN_EMS
    return TiqqunPageSize(width = letter * ems + margins, height = letter * rows, letterSize = letter)
}

/** The column as a screen reader speaks it: its number and the vocalized text. */
internal fun tiqqunSpokenText(column: ScrollColumn, inputs: PasukDisplayInputs): String =
    column.rows.flatMap { it.blocks }.flatten().joinToString(
        separator = " ",
        prefix = "עמוד ${Gematria.toLetters(column.number)}. ",
    ) { it.pointedText(inputs) }

private const val COPY_UNAVAILABLE = "פריסת ספר התורה אינה זמינה"
private const val COPY_TO_START = "לתחילת הפרשה"
private const val COPY_PREVIOUS = "גלילה לעמוד הקודם"
private const val COPY_NEXT = "גלילה לעמוד הבא"
private const val COPY_TOGGLE = "מעבר בין ספר תורה לניקוד וטעמים"
private const val TORAH_COLUMNS = 245f
private const val ROWS_PER_COLUMN = 42
private const val VISIBLE_ROW_OVERSCAN = 2
private const val COLUMNS_PER_SHEET = 4
private const val ROLLER_WIDTH_DP = 28
private const val BOTH_SIDES_MIN_WIDTH_DP = 600
private const val TOUCH_TARGET_DP = 48
private const val NOTE_MARGIN_DP = 34
private const val END_MARGIN_DP = 12
private const val NOTE_SIZE_DP = 10
private const val MIN_LETTER_DP = 8
private const val MAX_LETTER_DP = 25
private const val BOTTOM_MARGIN_EMS = 2.4f
private const val SEAM_STITCH_DP = 6
private const val SEAM_THREAD = 4
private val tableColor = Color(0xFF1B3260)
private val seamShade = Color(0x73462C0C)
