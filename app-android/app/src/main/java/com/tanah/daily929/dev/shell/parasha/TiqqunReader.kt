package com.tanah.daily929.dev.shell.parasha

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.parasha.ParashaUnit
import com.tanah.daily929.dev.parasha.TiqqunDivision
import com.tanah.daily929.dev.reader.text.PasukDisplayInputs

/** How the words and the margin notes are displayed. */
internal class TiqqunInk(val inputs: PasukDisplayInputs, val notes: TiqqunMarginNotes)

/** Reader custom and reference data needed beyond the drawn Torah ink. */
internal class TiqqunReadingContext(val haftaraCustom: String, val perekCatalog: PerekCatalog?)

/** Text inputs plus either regular parasha notes or a special day's division list. */
internal class TiqqunReadingContent(
    val inputs: PasukDisplayInputs,
    val regularNotes: TiqqunMarginNotes?,
    val divisions: List<TiqqunDivision> = emptyList(),
    val divisionCustom: String = "",
    val scrollTitleOffset: Int? = null,
    val startLabel: String? = COPY_TO_START,
)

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

/** The open weekly parasha as a Sefer Torah with its Haftarah scroll beneath it. */
@Composable
internal fun TiqqunReader(
    unitId: Int,
    state: TiqqunState,
    ink: TiqqunInk,
    context: TiqqunReadingContext,
    modifier: Modifier,
) {
    TiqqunReadingReader(
        readingKey = parashaReadingKey(unitId),
        state = state,
        content = TiqqunReadingContent(ink.inputs, ink.notes),
        context = context,
        modifier = modifier,
    )
}

/** One weekly or special reading as its Torah scrolls with the Haftarah scroll beneath them. */
@Composable
internal fun TiqqunReadingReader(
    readingKey: String,
    state: TiqqunState,
    content: TiqqunReadingContent,
    context: TiqqunReadingContext,
    modifier: Modifier,
) {
    val hasContent = state.torahScrolls.any { it.columns.isNotEmpty() } ||
        state.haftarahScrolls.any { it.columns.isNotEmpty() }
    Box(modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
        when {
            state.readingKey != readingKey -> CircularProgressIndicator()
            !hasContent -> Text(COPY_UNAVAILABLE)
            else -> key(readingKey) { TiqqunScrolls(state, content, context) }
        }
    }
}

@Composable
internal fun rememberTiqqunStyle(view: TiqqunView, page: TiqqunPageSize, ink: TiqqunInk) =
    remember(view, page.width, page.height, page.letterSize, ink.inputs, ink.notes) {
        TiqqunPageStyle(view, page, ink.inputs, ink.notes)
    }


internal fun tiqqunMetrics(page: TiqqunPageSize, density: Density): TiqqunMetrics {
    val handle = with(density) { TIQQUN_HANDLE_DP.dp.toPx() }
    val letter = with(density) { page.letterSize.toPx() }
    return TiqqunMetrics(
        handle = handle,
        rowHeight = letter * TIQQUN_ROW_HEIGHT_EMS,
        topMargin = letter * TOP_MARGIN_EMS,
        torahStageHeight = with(density) { page.height.toPx() } + handle * 2,
    )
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
internal const val BOTH_SIDES_MIN_WIDTH_DP = 600
private const val END_MARGIN_DP = 12
private const val MIN_LETTER_DP = 8
private const val MAX_LETTER_DP = 25
private const val BOTTOM_MARGIN_EMS = 2.4f
