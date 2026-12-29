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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.RadioButton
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
import com.tanah.daily929.dev.parasha.MinhagOption
import com.tanah.daily929.dev.parasha.MinhagPreferences
import com.tanah.daily929.dev.parasha.ParashaDisplayBuilder
import com.tanah.daily929.dev.parasha.ParashaDisplayRow
import com.tanah.daily929.dev.parasha.ParashaUnit
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.reader.text.PasukDisplayInputs
import com.tanah.daily929.dev.reader.text.TaamimMode
import com.tanah.daily929.dev.shell.DivisionReaderActions
import com.tanah.daily929.dev.shell.DivisionReaderControl
import com.tanah.daily929.dev.shell.DivisionReaderControls
import com.tanah.daily929.dev.shell.DivisionReaderLabels
import com.tanah.daily929.dev.shell.ShellAdaptive
import com.tanah.daily929.dev.shell.ShellWindowMetrics
import com.tanah.daily929.dev.shell.automationResourceId
import com.tanah.daily929.dev.shell.divisionReaderSwipe
import kotlinx.coroutines.launch

internal class ParashaReaderData(
    val adjacent: Pair<ParashaUnit?, ParashaUnit?>,
    val rows: List<ParashaDisplayRow>,
    val rowsLoading: Boolean,
    val aliyahCustom: String,
    val haftaraCustom: String,
    val tiqqun: TiqqunState,
)

internal class ParashaLayout(val capsuleVisible: Boolean, windowMetrics: ShellWindowMetrics) {
    val maxWidthDp = ShellAdaptive.scaffoldContentMaxWidthDp(windowMetrics)
}

internal class ParashaDisplay(
    val perekCatalog: PerekCatalog?,
    val preferences: AppPreferences?,
    val inputs: PasukDisplayInputs,
    val layout: ParashaLayout,
    val modes: ParashaReadingModes,
    val selection: ParashaSelection,
)

internal class ParashaRowText(display: ParashaDisplay) {
    val inputs = display.inputs
    val fontSp = (BASE_PASUK_SP * (display.preferences?.pasukFontFactor ?: 1.0))
        .toFloat().coerceIn(MIN_PASUK_SP, MAX_PASUK_SP)
    val letterSpacingSp =
        (display.preferences?.readingLetterSpacing ?: AppPreferences.READING_LETTER_SPACING_DEFAULT).toFloat()
    val modes = display.modes
    val selection = display.selection
}

/**
 * Renders one weekly parasha unit with live Aliyah & Haftarah custom selectors,
 * Torah + Haftarah scripture rows respecting user masking/font preferences,
 * quick jump to Haftarah, and previous/next parasha stepping.
 */
@Composable
internal fun ParashaReaderContent(
    unit: ParashaUnit,
    listState: LazyListState,
    data: ParashaReaderData,
    display: ParashaDisplay,
    callbacks: ParashaReaderCallbacks,
) {
    val coroutineScope = rememberCoroutineScope()
    val rowText = ParashaRowText(display)
    val torahRangeLabel = remember(unit, display.perekCatalog) {
        ParashaDisplayBuilder.rangeLabel(unit.torahRange, display.perekCatalog)
    }
    val rows = rememberParashaReadingRows(data.rows, display.modes)
    val firstHaftaraIndex = remember(rows) { firstHaftaraRowIndex(rows) }
    val maxWidthDp = display.layout.maxWidthDp
    val topPadding = if (display.layout.capsuleVisible) CAPSULE_CLEARANCE_DP.dp else HEADER_PADDING_DP.dp

    Column(
        modifier = Modifier
            .fillMaxSize()
            .automationResourceId("ParashaReaderScreen", "$COPY_PARASHA_PREFIX${unit.heading}"),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        ParashaReaderHeader(
            adjacent = data.adjacent,
            actions = callbacks.unitActions,
            onShowPicker = callbacks.onShowPicker,
            modifier = Modifier.widthIn(max = maxWidthDp.dp).fillMaxWidth()
                .padding(horizontal = CONTENT_PADDING_DP.dp)
                .padding(top = topPadding, bottom = 8.dp),
        ) {
            ParashaTitleAndJumpRow(
                heading = unit.heading,
                torahRangeLabel = torahRangeLabel,
                hasHaftara = firstHaftaraIndex >= 0 && !display.modes.scrollEnabled,
                onJumpTorah = { coroutineScope.launch { listState.animateScrollToItem(0) } },
                onJumpHaftara = { coroutineScope.launch { listState.animateScrollToItem(firstHaftaraIndex) } },
            )
        }
        if (!display.modes.scrollEnabled) {
            CustomSelectorPanel(data, maxWidthDp, callbacks)
        }
        ParashaReadingModesRow(
            display,
            Modifier.widthIn(max = maxWidthDp.dp).fillMaxWidth().padding(horizontal = CONTENT_PADDING_DP.dp),
        ) {
            restoreParashaRepeatAnchor(listState, rows, data.rows)
            display.modes.toggleShnayimMikra()
        }
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        if (display.modes.scrollEnabled) {
            TiqqunReader(unit.unitId, data.tiqqun, display.inputs, Modifier.weight(1f))
        } else {
            ParashaReaderBody(
                rows = rows,
                rowsLoading = data.rowsLoading,
                listState = listState,
                rowText = rowText,
                callbacks = callbacks,
                modifier = Modifier.weight(1f).widthIn(max = maxWidthDp.dp),
            )
            ParashaSelectionSlot(unit, data, display, Modifier.widthIn(max = maxWidthDp.dp))
        }
    }
}

@Composable
private fun ParashaReaderBody(
    rows: List<ParashaReadingItem>,
    rowsLoading: Boolean,
    listState: LazyListState,
    rowText: ParashaRowText,
    callbacks: ParashaReaderCallbacks,
    modifier: Modifier,
) {
    if (rowsLoading) {
        Box(modifier = modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
            CircularProgressIndicator()
        }
    } else {
        LazyColumn(
            state = listState,
            modifier = modifier.fillMaxWidth().divisionReaderSwipe(callbacks.unitActions),
            contentPadding = PaddingValues(
                horizontal = CONTENT_PADDING_DP.dp,
                vertical = 12.dp,
            ),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            items(items = rows, key = { it.key }) { row ->
                ParashaRowItem(
                    row = row,
                    rowText = rowText,
                    selection = rowText.selection,
                    onOpenPerek = callbacks.onOpenPerek,
                )
            }
        }
    }
}

@Composable
private fun ParashaReadingModesRow(
    display: ParashaDisplay,
    modifier: Modifier,
    onToggleShnayimMikra: () -> Unit,
) {
    val modes = display.modes
    Row(
        modifier = modifier.horizontalScroll(rememberScrollState()).automationResourceId("ParashaReadingModesRow"),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        FilterChip(
            selected = modes.scrollEnabled,
            onClick = modes::toggleScroll,
            label = { Text("ספר תורה") },
            modifier = Modifier.heightIn(min = MIN_TOUCH_TARGET_DP.dp).automationResourceId("ParashaScrollChip"),
        )
        FilterChip(
            selected = modes.shnayimMikraEnabled,
            onClick = onToggleShnayimMikra,
            label = { Text("שניים מקרא") },
            modifier = Modifier.heightIn(min = MIN_TOUCH_TARGET_DP.dp).automationResourceId("ParashaShnayimMikraChip"),
        )
        FilterChip(
            selected = modes.tikkunKorimEnabled,
            onClick = modes::toggleTikkunKorim,
            label = { Text("תיקון קוראים") },
            modifier = Modifier.heightIn(min = MIN_TOUCH_TARGET_DP.dp).automationResourceId("ParashaTikkunKorimChip"),
        )
        TaamimModeChip(display)
    }
}

@Composable
private fun TaamimModeChip(display: ParashaDisplay) {
    var menuOpen by remember { mutableStateOf(false) }
    val current = display.inputs.taamimMode
    Box {
        FilterChip(
            selected = current != TaamimMode.MESHULAV,
            onClick = { menuOpen = true },
            enabled = display.preferences != null,
            label = { Text("טעמים") },
            modifier = Modifier.heightIn(min = MIN_TOUCH_TARGET_DP.dp).automationResourceId("ParashaTaamimModeChip"),
        )
        DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
            for ((mode, label) in taamimChoices) {
                DropdownMenuItem(
                    text = { Text(label) },
                    leadingIcon = { RadioButton(selected = mode == current, onClick = null) },
                    onClick = {
                        display.preferences?.let { display.modes.applyTaamimMode(it, mode) }
                        menuOpen = false
                    },
                )
            }
        }
    }
}

@Composable
private fun ParashaReaderHeader(
    adjacent: Pair<ParashaUnit?, ParashaUnit?>,
    actions: DivisionReaderActions,
    onShowPicker: () -> Unit,
    modifier: Modifier,
    title: @Composable () -> Unit,
) {
    val (prevUnit, nextUnit) = adjacent
    Column(modifier) {
        DivisionReaderControls(
            labels = DivisionReaderLabels(
                DivisionReaderControl(prevUnit?.heading ?: COPY_PREV_PARASHA, "ParashaPrevButton"),
                DivisionReaderControl(nextUnit?.heading ?: COPY_NEXT_PARASHA, "ParashaNextButton"),
            ),
            actions = actions,
            picker = DivisionReaderControl("בחירת פרשה", "UnitPickerButton"),
            onShowPicker = onShowPicker,
        )
        title()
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
    data: ParashaReaderData,
    maxWidthDp: Float,
    callbacks: ParashaReaderCallbacks,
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
            selectedId = data.aliyahCustom,
            onSelect = callbacks.onSelectAliyahCustom,
        )
        MinhagChipRow(
            rowLabel = COPY_HAFTARA_ROW_LABEL,
            rowTag = "ParashaHaftaraCustomRow",
            options = MinhagPreferences.haftaraOptions,
            selectedId = data.haftaraCustom,
            onSelect = callbacks.onSelectHaftaraCustom,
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

@Composable
private fun rememberParashaReadingRows(
    rows: List<ParashaDisplayRow>,
    modes: ParashaReadingModes,
): List<ParashaReadingItem> {
    val repeat = modes.shnayimMikraEnabled
    val tikkun = modes.tikkunKorimEnabled
    return remember(rows, repeat, tikkun) { parashaReadingRows(rows, repeat, tikkun) }
}

private fun firstHaftaraRowIndex(rows: List<ParashaReadingItem>): Int =
    rows.indexOfFirst { ((it as? ParashaReadingRow)?.row as? ParashaDisplayRow.SectionHeader)?.isHaftara == true }

private val taamimChoices = listOf(
    TaamimMode.MESHULAV to "משולב",
    TaamimMode.TACHTON to "טעם תחתון",
    TaamimMode.ELYON to "טעם עליון",
)

private const val COPY_PARASHA_PREFIX = "פרשת "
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
