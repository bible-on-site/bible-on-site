package com.tanah.daily929.dev.shell.parasha

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.pager.PagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.parasha.HaftarahScroll
import com.tanah.daily929.dev.parasha.ScrollColumn
import com.tanah.daily929.dev.shell.automationResourceId

/** Torah surface and viewport facts the stacked scroll content needs. */
internal class TiqqunTorahPresentation(
    val columns: List<ScrollColumn>,
    val pager: PagerState,
    val style: TiqqunPageStyle,
    val isWide: Boolean,
)

/** User actions that cross individual scroll surfaces. */
internal class TiqqunScrollActions(
    val onSelectHaftarah: (String) -> Unit,
    val onBeforeViewChange: () -> Unit,
    val onToStart: () -> Unit,
)

/** The toolbar and the vertically stacked Torah and Haftarah scroll surfaces. */
@Composable
internal fun TiqqunScrollContent(
    torah: TiqqunTorahPresentation,
    haftarah: TiqqunHaftarahPresentation?,
    environment: TiqqunScrollEnvironment,
    actions: TiqqunScrollActions,
    perekCatalog: PerekCatalog?,
) {
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
        Column(Modifier.fillMaxSize()) {
            TiqqunToolbar(
                environment.state,
                torah.style.view,
                torah.isWide,
                actions.onBeforeViewChange,
                actions.onToStart,
            )
            Box(
                Modifier.weight(1f).fillMaxWidth().background(tableColor).verticalScroll(environment.scroll)
                    .automationResourceId(TIQQUN_SCROLLS_ID),
            ) {
                Column(Modifier.fillMaxWidth()) {
                    TiqqunScrollStage(
                        spec = torahSurfaceSpec(torah.columns),
                        style = torah.style,
                        runtime = environment.runtime(torah.pager),
                    )
                    if (haftarah != null) {
                        TiqqunHaftarahSection(
                            presentation = haftarah,
                            environment = environment,
                            perekCatalog = perekCatalog,
                            onSelect = actions.onSelectHaftarah,
                        )
                    }
                }
            }
        }
    }
}

private fun torahSurfaceSpec(columns: List<ScrollColumn>) = TiqqunScrollSurfaceSpec(
    surfaceId = TIQQUN_SURFACE_TORAH,
    columns = columns,
    rowCount = TIQQUN_ROWS_PER_COLUMN,
    contentTop = 0f,
    trackTorahWinding = true,
    automation = TiqqunScrollAutomation(COPY_SCROLL_TORAH, TIQQUN_PARCHMENT_ID, TIQQUN_ROW_PREFIX),
)

internal fun haftarahSurfaceSpec(
    haftarah: HaftarahScroll,
    rowCount: Int,
    contentTop: Float,
) = TiqqunScrollSurfaceSpec(
    surfaceId = haftarah.reading.id,
    columns = haftarah.columns,
    rowCount = rowCount,
    contentTop = contentTop,
    trackTorahWinding = false,
    automation = TiqqunScrollAutomation(
        "$TIQQUN_HAFTARAH_LABEL ${haftarah.reading.label}",
        TIQQUN_HAFTARAH_PARCHMENT_ID,
        "$TIQQUN_HAFTARAH_ROW_PREFIX${haftarah.reading.id}",
    ),
)

@Composable
private fun TiqqunToolbar(
    state: TiqqunState,
    view: TiqqunView,
    isWide: Boolean,
    onBeforeViewChange: () -> Unit,
    onToStart: () -> Unit,
) {
    Row(
        Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp)
            .automationResourceId("TiqqunToolbar"),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        for (option in TiqqunView.entries.filter { isWide || it != TiqqunView.BOTH }) {
            TiqqunChip(option.label, option == view) {
                if (option != view) {
                    onBeforeViewChange()
                    state.choose(option)
                }
            }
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
internal fun TiqqunChip(label: String, selected: Boolean, modifier: Modifier = Modifier, onClick: () -> Unit) {
    FilterChip(selected, onClick, { Text(label, maxLines = 1) }, modifier.heightIn(min = TOUCH_TARGET_DP.dp))
}

private const val TIQQUN_SCROLLS_ID = "TiqqunScrolls"
private const val TIQQUN_PARCHMENT_ID = "TiqqunParchment"
private const val TIQQUN_HAFTARAH_PARCHMENT_ID = "TiqqunHaftarahParchment"
private const val TIQQUN_ROW_PREFIX = "TiqqunRow"
private const val TIQQUN_HAFTARAH_ROW_PREFIX = "TiqqunHaftarahRow-"
private const val COPY_SCROLL_TORAH = "ספר תורה"
private const val COPY_TO_START = "לתחילת הפרשה"
private const val TOUCH_TARGET_DP = 48
private val tableColor = Color(0xFF1B3260)
