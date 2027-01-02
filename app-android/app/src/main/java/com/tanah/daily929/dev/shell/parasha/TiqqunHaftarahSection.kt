package com.tanah.daily929.dev.shell.parasha

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.parasha.HaftarahScroll
import com.tanah.daily929.dev.parasha.ParashaDisplayBuilder
import com.tanah.daily929.dev.shell.automationResourceId

/** The visible Haftarah scroll, with its custom selector measured as part of the vertical layout. */
@Composable
internal fun TiqqunHaftarahSection(
    presentation: TiqqunHaftarahPresentation,
    environment: TiqqunScrollEnvironment,
    onSelect: (String) -> Unit,
) {
    val activeHaftarah = presentation.active
    TiqqunHaftarahIntro(
        scrolls = presentation.scrolls,
        shownId = activeHaftarah.reading.id,
        perekCatalog = environment.perekCatalog,
        onSelect = onSelect,
        modifier = Modifier.fillMaxWidth().onSizeChanged { size ->
            environment.registry.haftarahIntroHeightPx = size.height
        },
    )
    key(activeHaftarah.reading.id) {
        val haftarahPager = rememberPagerState { activeHaftarah.columns.size }
        TiqqunScrollStage(
            spec = haftarahSurfaceSpec(activeHaftarah, presentation.rowCount, presentation.contentTop),
            style = presentation.style,
            runtime = environment.runtime(haftarahPager),
        )
    }
    activeHaftarah.reading.note?.let { note ->
        Text(
            text = note,
            color = haftarahChipLabel,
            style = MaterialTheme.typography.bodyMedium,
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp)
                .automationResourceId("TiqqunHaftarahNote"),
        )
    }
}

/** Heading and custom selector of the one visible Haftarah scroll. */
@Composable
private fun TiqqunHaftarahIntro(
    scrolls: List<HaftarahScroll>,
    shownId: String,
    perekCatalog: PerekCatalog?,
    onSelect: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier) {
        Text(
            TIQQUN_HAFTARAH_LABEL,
            color = haftarahGold,
            style = MaterialTheme.typography.titleLarge,
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp).semantics { heading() },
        )
        Row(
            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp)
                .automationResourceId("TiqqunHaftarahVariants"),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            for (scroll in scrolls) {
                val refSpan = remember(scroll.reading, perekCatalog) {
                    scroll.reading.ranges.joinToString(" + ") { range ->
                        ParashaDisplayBuilder.rangeLabel(range, perekCatalog)
                    }
                }
                val selected = scroll.reading.id == shownId
                FilterChip(
                    selected = selected,
                    onClick = { onSelect(scroll.reading.id) },
                    label = { Text("${scroll.reading.label}  $refSpan", maxLines = 1) },
                    modifier = Modifier.heightIn(min = TOUCH_TARGET_DP.dp)
                        .automationResourceId("TiqqunHaftarahVariant-${scroll.reading.id}"),
                    colors = FilterChipDefaults.filterChipColors(
                        containerColor = haftarahChipCloth,
                        labelColor = haftarahChipLabel,
                        selectedContainerColor = haftarahChipSelected,
                        selectedLabelColor = haftarahChipSelectedLabel,
                    ),
                    border = FilterChipDefaults.filterChipBorder(
                        enabled = true,
                        selected = selected,
                        borderColor = haftarahChipBorder,
                        selectedBorderColor = haftarahGold,
                    ),
                )
            }
        }
    }
}

internal const val TIQQUN_HAFTARAH_LABEL = "הפטרה"
private const val TOUCH_TARGET_DP = 48
private val haftarahGold = Color(0xFFF0D58C)
private val haftarahChipCloth = Color(0x33000000)
private val haftarahChipLabel = Color(0xFFF7E9C8)
private val haftarahChipBorder = Color(0x99F0D58C)
private val haftarahChipSelected = Color(0xFFF1E4C6)
private val haftarahChipSelectedLabel = Color(0xFF2B1A08)
