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
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.parasha.HaftarahScroll
import com.tanah.daily929.dev.shell.automationResourceId

/** One Torah surface, its horizontal pager, and its measured position in the reading column. */
internal class TiqqunTorahSurface(
    val data: TiqqunTorahScrollData,
    val pager: PagerState,
    val contentTop: () -> Float,
)

/** Torah surfaces and viewport facts the stacked scroll content needs. */
internal class TiqqunTorahPresentation(
    val surfaces: List<TiqqunTorahSurface>,
    val style: TiqqunPageStyle,
    val isWide: Boolean,
)

/** User actions that cross individual scroll surfaces. */
internal class TiqqunScrollActions(
    val startLabel: String?,
    val onSelectHaftarah: (String) -> Unit,
    val onBeforeViewChange: () -> Unit,
    val onToStart: () -> Unit,
)

/** The toolbar and the vertically stacked division notes, Torah scrolls, and Haftarah scroll. */
@Composable
internal fun TiqqunScrollContent(
    torah: TiqqunTorahPresentation,
    haftarah: TiqqunHaftarahPresentation?,
    environment: TiqqunScrollEnvironment,
    actions: TiqqunScrollActions,
    headerContent: (@Composable () -> Unit)? = null,
) {
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
        Column(Modifier.fillMaxSize()) {
            TiqqunToolbar(
                environment.state,
                torah.style.view,
                torah.isWide,
                actions,
            )
            Box(
                Modifier.weight(1f).fillMaxWidth().background(tableColor).verticalScroll(environment.scroll)
                    .automationResourceId(TIQQUN_SCROLLS_ID),
            ) {
                TiqqunReadingColumnContent(
                    torah = torah,
                    haftarah = haftarah,
                    environment = environment,
                    onSelectHaftarah = actions.onSelectHaftarah,
                    headerContent = headerContent,
                )
            }
        }
    }
}

@Composable
private fun TiqqunReadingColumnContent(
    torah: TiqqunTorahPresentation,
    haftarah: TiqqunHaftarahPresentation?,
    environment: TiqqunScrollEnvironment,
    onSelectHaftarah: (String) -> Unit,
    headerContent: (@Composable () -> Unit)?,
) {
    Column(Modifier.fillMaxWidth()) {
        if (headerContent != null) {
            Box(
                Modifier.fillMaxWidth().onSizeChanged { size ->
                    environment.registry.divisionHeaderHeightPx = size.height
                },
            ) {
                headerContent()
            }
        }
        for (surface in torah.surfaces) {
            key(surface.data.surfaceId) {
                TiqqunTorahSurfaceBlock(surface, torah.style, environment)
            }
        }
        if (haftarah != null) {
            TiqqunHaftarahSection(
                presentation = haftarah,
                environment = environment,
                onSelect = onSelectHaftarah,
            )
        }
    }
}

@Composable
private fun TiqqunTorahSurfaceBlock(
    surface: TiqqunTorahSurface,
    style: TiqqunPageStyle,
    environment: TiqqunScrollEnvironment,
) {
    Column(
        Modifier.fillMaxWidth().onSizeChanged { size ->
            environment.registry.torahBlockHeights[surface.data.surfaceId] = size.height
        },
    ) {
        surface.data.title?.let { title ->
            Text(
                text = title,
                modifier = Modifier.fillMaxWidth()
                    .onSizeChanged { size ->
                        environment.registry.torahTitleHeights[surface.data.surfaceId] = size.height
                    }
                    .padding(vertical = 8.dp)
                    .automationResourceId("TiqqunScrollTitle-${surface.data.surfaceId}"),
                color = scrollTitleColor,
                style = MaterialTheme.typography.titleMedium,
                textAlign = TextAlign.Center,
            )
        }
        TiqqunScrollStage(
            spec = torahSurfaceSpec(surface),
            style = style,
            runtime = environment.runtime(surface.pager),
        )
    }
}

private fun torahSurfaceSpec(surface: TiqqunTorahSurface): TiqqunScrollSurfaceSpec {
    val suffix = if (surface.data.surfaceId == TIQQUN_SURFACE_TORAH) "" else "-${surface.data.surfaceId}"
    return TiqqunScrollSurfaceSpec(
        surfaceId = surface.data.surfaceId,
        columns = surface.data.columns,
        rowCount = TIQQUN_ROWS_PER_COLUMN,
        contentTop = surface.contentTop,
        trackTorahWinding = true,
        automation = TiqqunScrollAutomation(
            surface.data.title ?: COPY_SCROLL_TORAH,
            "$TIQQUN_PARCHMENT_ID$suffix",
            "$TIQQUN_ROW_PREFIX$suffix",
        ),
    )
}

internal fun haftarahSurfaceSpec(
    haftarah: HaftarahScroll,
    rowCount: Int,
    contentTop: () -> Float,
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
    actions: TiqqunScrollActions,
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
                    actions.onBeforeViewChange()
                    state.choose(option)
                }
            }
        }
        for (option in TiqqunCasing.entries) {
            TiqqunChip(option.label, option == state.casing, Modifier.automationResourceId(option.automationId)) {
                state.choose(option)
            }
        }
        actions.startLabel?.let { label ->
            TextButton(
                onClick = actions.onToStart,
                modifier = Modifier.heightIn(min = TOUCH_TARGET_DP.dp),
            ) { Text(label) }
        }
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
internal const val COPY_TO_START = "לתחילת הפרשה"
private const val TOUCH_TARGET_DP = 48
private val tableColor = Color(0xFF1B3260)
private val scrollTitleColor = Color(0xFF9DB1D1)
