package com.tanah.daily929.dev.shell.parasha

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.parasha.MinhagOption
import com.tanah.daily929.dev.parasha.MinhagPreferences
import com.tanah.daily929.dev.parasha.ParashaDisplayBuilder
import com.tanah.daily929.dev.parasha.ParashaDisplayRow
import com.tanah.daily929.dev.parasha.ParashaUnit
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.reader.text.PasukDisplayInputs
import com.tanah.daily929.dev.reader.text.TaamimVariantsTable
import com.tanah.daily929.dev.shell.ShellAdaptive
import com.tanah.daily929.dev.shell.ShellWindowMetrics
import com.tanah.daily929.dev.shell.automationResourceId
import kotlinx.coroutines.launch

/**
 * Renders one weekly parasha unit with live Aliyah & Haftarah custom selectors,
 * Torah + Haftarah scripture rows respecting user masking/font preferences,
 * quick jump to Haftarah, and previous/next parasha stepping.
 */
@Composable
internal fun ParashaReaderContent(
    unit: ParashaUnit,
    adjacent: Pair<ParashaUnit?, ParashaUnit?>,
    rows: List<ParashaDisplayRow>,
    rowsLoading: Boolean,
    aliyahCustom: String,
    haftaraCustom: String,
    perekCatalog: PerekCatalog?,
    preferences: AppPreferences?,
    taamimTable: TaamimVariantsTable?,
    capsuleVisible: Boolean,
    windowMetrics: ShellWindowMetrics,
    callbacks: ParashaReaderCallbacks,
) {
    val listState = rememberLazyListState()
    LaunchedEffect(unit.unitId) { listState.scrollToItem(0) }
    val coroutineScope = rememberCoroutineScope()
    val displayInputs = remember(preferences, taamimTable) { parashaDisplayInputs(preferences, taamimTable) }
    val pasukFontSp = readerFontSp(preferences)
    val letterSpacingSp = readerLetterSpacingSp(preferences)
    val torahRangeLabel = remember(unit, perekCatalog) {
        ParashaDisplayBuilder.rangeLabel(unit.torahRange, perekCatalog)
    }
    val firstHaftaraIndex = remember(rows) { firstHaftaraRowIndex(rows) }
    val maxWidthDp = ShellAdaptive.scaffoldContentMaxWidthDp(windowMetrics)
    val topPadding = if (capsuleVisible) CAPSULE_CLEARANCE_DP.dp else HEADER_PADDING_DP.dp

    Column(
        modifier = Modifier
            .fillMaxSize()
            .automationResourceId("ParashaReaderScreen", "$COPY_PARASHA_PREFIX${unit.heading}"),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        ParashaReaderHeader(
            unit = unit,
            torahRangeLabel = torahRangeLabel,
            adjacent = adjacent,
            hasHaftara = firstHaftaraIndex >= 0,
            topPaddingDp = topPadding.value,
            maxWidthDp = maxWidthDp,
            onBackToList = callbacks.onBackToList,
            onSelectParasha = callbacks.onSelectParasha,
            onJumpTorah = { coroutineScope.launch { listState.animateScrollToItem(0) } },
            onJumpHaftara = {
                if (firstHaftaraIndex >= 0) {
                    coroutineScope.launch { listState.animateScrollToItem(firstHaftaraIndex) }
                }
            },
        )
        CustomSelectorPanel(
            aliyahCustom = aliyahCustom,
            haftaraCustom = haftaraCustom,
            maxWidthDp = maxWidthDp,
            onSelectAliyahCustom = callbacks.onSelectAliyahCustom,
            onSelectHaftaraCustom = callbacks.onSelectHaftaraCustom,
        )
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        ParashaReaderBody(
            rows = rows,
            rowsLoading = rowsLoading,
            listState = listState,
            displayInputs = displayInputs,
            pasukFontSp = pasukFontSp,
            letterSpacingSp = letterSpacingSp,
            maxWidthDp = maxWidthDp,
            onOpenPerek = callbacks.onOpenPerek,
            modifier = Modifier.weight(1f),
        )
    }
}

@Composable
private fun ParashaReaderBody(
    rows: List<ParashaDisplayRow>,
    rowsLoading: Boolean,
    listState: LazyListState,
    displayInputs: PasukDisplayInputs,
    pasukFontSp: Float,
    letterSpacingSp: Float,
    maxWidthDp: Float,
    onOpenPerek: (Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    if (rowsLoading) {
        Box(modifier = modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
            CircularProgressIndicator()
        }
    } else {
        LazyColumn(
            state = listState,
            modifier = modifier
                .widthIn(max = maxWidthDp.dp)
                .fillMaxWidth(),
            contentPadding = PaddingValues(
                horizontal = CONTENT_PADDING_DP.dp,
                vertical = 12.dp,
            ),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            items(items = rows, key = { it.key }) { row ->
                ParashaRowItem(
                    row = row,
                    displayInputs = displayInputs,
                    pasukFontSp = pasukFontSp,
                    letterSpacingSp = letterSpacingSp,
                    onOpenPerek = onOpenPerek,
                )
            }
        }
    }
}

@Composable
private fun ParashaReaderHeader(
    unit: ParashaUnit,
    torahRangeLabel: String,
    adjacent: Pair<ParashaUnit?, ParashaUnit?>,
    hasHaftara: Boolean,
    topPaddingDp: Float,
    maxWidthDp: Float,
    onBackToList: () -> Unit,
    onSelectParasha: (Int) -> Unit,
    onJumpTorah: () -> Unit,
    onJumpHaftara: () -> Unit,
) {
    val (prevUnit, nextUnit) = adjacent
    Column(
        modifier = Modifier
            .widthIn(max = maxWidthDp.dp)
            .fillMaxWidth()
            .padding(horizontal = CONTENT_PADDING_DP.dp)
            .padding(top = topPaddingDp.dp, bottom = 8.dp),
    ) {
        ParashaTopActionRow(
            prevUnit = prevUnit,
            nextUnit = nextUnit,
            onBackToList = onBackToList,
            onSelectParasha = onSelectParasha,
        )
        ParashaTitleAndJumpRow(
            heading = unit.heading,
            torahRangeLabel = torahRangeLabel,
            hasHaftara = hasHaftara,
            onJumpTorah = onJumpTorah,
            onJumpHaftara = onJumpHaftara,
        )
    }
}

@Composable
private fun ParashaTopActionRow(
    prevUnit: ParashaUnit?,
    nextUnit: ParashaUnit?,
    onBackToList: () -> Unit,
    onSelectParasha: (Int) -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        TextButton(
            onClick = onBackToList,
            modifier = Modifier
                .heightIn(min = MIN_TOUCH_TARGET_DP.dp)
                .automationResourceId("ParashaBackToListButton", COPY_ALL_PARASHIYOT),
        ) {
            Text(COPY_ALL_PARASHIYOT)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            TextButton(
                onClick = { prevUnit?.let { onSelectParasha(it.unitId) } },
                enabled = prevUnit != null,
                modifier = Modifier
                    .heightIn(min = MIN_TOUCH_TARGET_DP.dp)
                    .automationResourceId("ParashaPrevButton", COPY_PREV_PARASHA),
            ) {
                Text(prevUnit?.heading ?: COPY_PREV_PARASHA)
            }
            TextButton(
                onClick = { nextUnit?.let { onSelectParasha(it.unitId) } },
                enabled = nextUnit != null,
                modifier = Modifier
                    .heightIn(min = MIN_TOUCH_TARGET_DP.dp)
                    .automationResourceId("ParashaNextButton", COPY_NEXT_PARASHA),
            ) {
                Text(nextUnit?.heading ?: COPY_NEXT_PARASHA)
            }
        }
    }
}

@Composable
private fun ParashaTitleAndJumpRow(
    heading: String,
    torahRangeLabel: String,
    hasHaftara: Boolean,
    onJumpTorah: () -> Unit,
    onJumpHaftara: () -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = "$COPY_PARASHA_PREFIX$heading",
                style = MaterialTheme.typography.headlineSmall,
                color = MaterialTheme.colorScheme.onBackground,
                modifier = Modifier.semantics { heading() },
            )
            if (torahRangeLabel.isNotEmpty()) {
                Text(
                    text = torahRangeLabel,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
        if (hasHaftara) {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                OutlinedButton(
                    onClick = onJumpTorah,
                    modifier = Modifier.heightIn(min = MIN_TOUCH_TARGET_DP.dp),
                ) {
                    Text(COPY_TORAH)
                }
                OutlinedButton(
                    onClick = onJumpHaftara,
                    modifier = Modifier
                        .heightIn(min = MIN_TOUCH_TARGET_DP.dp)
                        .automationResourceId("ParashaJumpHaftaraButton", COPY_HAFTARA),
                ) {
                    Text(COPY_HAFTARA)
                }
            }
        }
    }
}

@Composable
private fun CustomSelectorPanel(
    aliyahCustom: String,
    haftaraCustom: String,
    maxWidthDp: Float,
    onSelectAliyahCustom: (String) -> Unit,
    onSelectHaftaraCustom: (String) -> Unit,
) {
    Column(
        modifier = Modifier
            .widthIn(max = maxWidthDp.dp)
            .fillMaxWidth()
            .padding(horizontal = CONTENT_PADDING_DP.dp, vertical = 6.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        MinhagChipRow(
            rowLabel = COPY_ALIYAH_ROW_LABEL,
            rowTag = "ParashaAliyahCustomRow",
            options = MinhagPreferences.aliyahOptions,
            selectedId = aliyahCustom,
            onSelect = onSelectAliyahCustom,
        )
        MinhagChipRow(
            rowLabel = COPY_HAFTARA_ROW_LABEL,
            rowTag = "ParashaHaftaraCustomRow",
            options = MinhagPreferences.haftaraOptions,
            selectedId = haftaraCustom,
            onSelect = onSelectHaftaraCustom,
        )
    }
}

@Composable
private fun MinhagChipRow(
    rowLabel: String,
    rowTag: String,
    options: List<MinhagOption>,
    selectedId: String,
    onSelect: (String) -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .horizontalScroll(rememberScrollState())
            .automationResourceId(rowTag, rowLabel),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = "$rowLabel:",
            style = MaterialTheme.typography.labelLarge,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(end = 4.dp),
        )
        for (option in options) {
            FilterChip(
                selected = option.id == selectedId,
                onClick = { onSelect(option.id) },
                label = { Text(option.label) },
                modifier = Modifier.heightIn(min = MIN_TOUCH_TARGET_DP.dp),
            )
        }
    }
}

private fun readerFontSp(preferences: AppPreferences?): Float =
    (BASE_PASUK_SP * (preferences?.pasukFontFactor ?: 1.0)).toFloat().coerceIn(MIN_PASUK_SP, MAX_PASUK_SP)

private fun readerLetterSpacingSp(preferences: AppPreferences?): Float =
    (preferences?.readingLetterSpacing ?: AppPreferences.READING_LETTER_SPACING_DEFAULT).toFloat()

private fun firstHaftaraRowIndex(rows: List<ParashaDisplayRow>): Int =
    rows.indexOfFirst { it is ParashaDisplayRow.SectionHeader && it.isHaftara }

private const val COPY_PARASHA_PREFIX = "פרשת "
private const val COPY_ALL_PARASHIYOT = "כל הפרשות"
private const val COPY_PREV_PARASHA = "הקודמת"
private const val COPY_NEXT_PARASHA = "הבאה"
private const val COPY_TORAH = "תורה"
private const val COPY_HAFTARA = "הפטרה"
private const val COPY_ALIYAH_ROW_LABEL = "עליות"
private const val COPY_HAFTARA_ROW_LABEL = "הפטרה"
private const val CAPSULE_CLEARANCE_DP = 68
private const val HEADER_PADDING_DP = 12
private const val CONTENT_PADDING_DP = 16
private const val MIN_TOUCH_TARGET_DP = 48
private const val BASE_PASUK_SP = 20.0
private const val MIN_PASUK_SP = 12f
private const val MAX_PASUK_SP = 44f
private const val LINE_HEIGHT_MULTIPLIER = 1.55f
