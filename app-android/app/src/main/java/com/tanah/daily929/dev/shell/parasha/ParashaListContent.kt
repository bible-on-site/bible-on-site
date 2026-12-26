package com.tanah.daily929.dev.shell.parasha

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.parasha.ParashaCatalog
import com.tanah.daily929.dev.parasha.ParashaDisplayBuilder
import com.tanah.daily929.dev.parasha.ParashaSeferGroup
import com.tanah.daily929.dev.parasha.ParashaUnit
import com.tanah.daily929.dev.shell.ShellAdaptive
import com.tanah.daily929.dev.shell.ShellWindowMetrics
import com.tanah.daily929.dev.shell.automationResourceId
import kotlinx.coroutines.launch

/**
 * Lists all 54 weekly Torah parashiyot grouped by their 5 Torah sefarim with
 * quick sefer-jump chips and canonical Torah range labels.
 */
@Composable
internal fun ParashaListContent(
    catalog: ParashaCatalog,
    perekCatalog: PerekCatalog?,
    capsuleVisible: Boolean,
    windowMetrics: ShellWindowMetrics,
    onSelectParasha: (Int) -> Unit,
) {
    val seferGroups = remember(catalog) { catalog.seferGroups() }
    val listState = rememberLazyListState()
    val coroutineScope = rememberCoroutineScope()
    var activeSeferId by remember(seferGroups) { mutableStateOf(seferGroups.firstOrNull()?.seferId) }
    val maxWidthDp = ShellAdaptive.scaffoldContentMaxWidthDp(windowMetrics)
    val topPadding = if (capsuleVisible) CAPSULE_CLEARANCE_DP.dp else STANDARD_PADDING_DP.dp
    val sectionStartIndexBySefer = remember(seferGroups) { seferStartIndices(seferGroups) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .automationResourceId("ParashaListScreen", COPY_PARASHA_TITLE),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        ParashaListHeader(
            seferGroups = seferGroups,
            activeSeferId = activeSeferId,
            maxWidthDp = maxWidthDp,
            topPaddingDp = topPadding.value,
            onSelectSefer = { seferId ->
                activeSeferId = seferId
                sectionStartIndexBySefer[seferId]?.let { targetIndex ->
                    coroutineScope.launch { listState.animateScrollToItem(targetIndex) }
                }
            },
        )
        LazyColumn(
            state = listState,
            modifier = Modifier
                .widthIn(max = maxWidthDp.dp)
                .fillMaxWidth()
                .weight(1f),
            contentPadding = PaddingValues(
                start = STANDARD_PADDING_DP.dp,
                end = STANDARD_PADDING_DP.dp,
                bottom = LIST_BOTTOM_PADDING_DP.dp,
            ),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            for (group in seferGroups) {
                item(key = "sefer-${group.seferId}") {
                    SeferSectionHeader(group)
                }
                items(items = group.units, key = { unit -> "parasha-${unit.unitId}" }) { unit ->
                    ParashaListRow(
                        unit = unit,
                        rangeSummary = remember(unit, perekCatalog) {
                            ParashaDisplayBuilder.rangeLabel(unit.torahRange, perekCatalog)
                        },
                        onClick = { onSelectParasha(unit.unitId) },
                    )
                }
            }
        }
    }
}

private fun seferStartIndices(seferGroups: List<ParashaSeferGroup>): Map<Int, Int> = buildMap {
    var index = 0
    for (group in seferGroups) {
        put(group.seferId, index)
        index += 1 + group.units.size
    }
}

@Composable
private fun ParashaListHeader(
    seferGroups: List<ParashaSeferGroup>,
    activeSeferId: Int?,
    maxWidthDp: Float,
    topPaddingDp: Float,
    onSelectSefer: (Int) -> Unit,
) {
    Column(
        modifier = Modifier
            .widthIn(max = maxWidthDp.dp)
            .fillMaxWidth()
            .padding(horizontal = STANDARD_PADDING_DP.dp)
            .padding(top = topPaddingDp.dp),
    ) {
        Text(
            text = COPY_PARASHA_TITLE,
            style = MaterialTheme.typography.headlineSmall,
            color = MaterialTheme.colorScheme.onBackground,
            modifier = Modifier.semantics { heading() },
        )
        Spacer(modifier = Modifier.height(4.dp))
        Text(
            text = COPY_PARASHA_SUBTITLE,
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Spacer(modifier = Modifier.height(12.dp))
        SeferJumpRow(
            groups = seferGroups,
            activeSeferId = activeSeferId,
            onSelectSefer = onSelectSefer,
        )
        Spacer(modifier = Modifier.height(8.dp))
    }
}

@Composable
private fun SeferJumpRow(
    groups: List<ParashaSeferGroup>,
    activeSeferId: Int?,
    onSelectSefer: (Int) -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .horizontalScroll(rememberScrollState()),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        for (group in groups) {
            FilterChip(
                selected = group.seferId == activeSeferId,
                onClick = { onSelectSefer(group.seferId) },
                label = { Text(group.seferName) },
                modifier = Modifier.heightIn(min = MIN_TOUCH_TARGET_DP.dp),
            )
        }
    }
}

@Composable
private fun SeferSectionHeader(group: ParashaSeferGroup) {
    Text(
        text = "${COPY_SEFER_PREFIX}${group.seferName} (${group.units.size})",
        style = MaterialTheme.typography.titleMedium,
        color = MaterialTheme.colorScheme.primary,
        modifier = Modifier
            .padding(top = 8.dp, bottom = 2.dp)
            .semantics { heading() },
    )
}

@Composable
private fun ParashaListRow(
    unit: ParashaUnit,
    rangeSummary: String,
    onClick: () -> Unit,
) {
    Surface(
        onClick = onClick,
        shape = MaterialTheme.shapes.medium,
        tonalElevation = 1.dp,
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = MIN_ROW_HEIGHT_DP.dp)
            .automationResourceId("ParashaListItem", "${COPY_PARASHA_PREFIX}${unit.heading}"),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 12.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = unit.heading,
                    style = MaterialTheme.typography.titleMedium,
                    color = MaterialTheme.colorScheme.onSurface,
                )
                if (rangeSummary.isNotEmpty()) {
                    Spacer(modifier = Modifier.height(2.dp))
                    Text(
                        text = rangeSummary,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
            if (unit.haftarot.size > 1) {
                Surface(
                    shape = MaterialTheme.shapes.small,
                    color = MaterialTheme.colorScheme.secondaryContainer,
                ) {
                    Text(
                        text = "${unit.haftarot.size} $COPY_HAFTARA_CUSTOMS_LABEL",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSecondaryContainer,
                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                    )
                }
            }
        }
    }
}

private const val COPY_PARASHA_TITLE = "פרשה על הפרק"
private const val COPY_PARASHA_SUBTITLE = "54 פרשות השבוע עם חלוקת עליות והפטרות לפי מנהג"
private const val COPY_SEFER_PREFIX = "ספר "
private const val COPY_PARASHA_PREFIX = "פרשת "
private const val COPY_HAFTARA_CUSTOMS_LABEL = "מנהגי הפטרה"
private const val CAPSULE_CLEARANCE_DP = 68
private const val STANDARD_PADDING_DP = 20
private const val LIST_BOTTOM_PADDING_DP = 24
private const val MIN_TOUCH_TARGET_DP = 48
private const val MIN_ROW_HEIGHT_DP = 56
