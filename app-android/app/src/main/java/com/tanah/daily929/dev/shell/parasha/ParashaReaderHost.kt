package com.tanah.daily929.dev.shell.parasha

import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import com.tanah.daily929.dev.calendar.learning.jerusalemLearningDate
import com.tanah.daily929.dev.parasha.ParashaCatalog
import com.tanah.daily929.dev.parasha.ParashaUnit
import com.tanah.daily929.dev.parasha.WeeklyParashaTarget
import com.tanah.daily929.dev.parasha.resolveWeeklyParasha
import com.tanah.daily929.dev.shell.DivisionRecitationFailureDialog
import com.tanah.daily929.dev.shell.ShellState

/** Reader chrome dependencies that do not change the unit's playback or row content. */
internal class ParashaReaderChrome(
    val scroll: ParashaScrollState,
    val layout: ParashaLayout,
    val navigation: ParashaNavigation,
)

/** Resolved catalog, UI state, shell state and chrome inputs of the active parasha reader. */
internal class ParashaReaderHostInput(
    val catalog: ParashaCatalog,
    val uiState: ParashaUiState,
    val state: ShellState,
    val chrome: ParashaReaderChrome,
)

/** Active-unit reader branch, including unit playback and the weekly-parasha action. */
@Composable
internal fun ParashaReaderHost(
    unit: ParashaUnit,
    input: ParashaReaderHostInput,
    onShowPicker: () -> Unit,
    onHolidayTarget: (WeeklyParashaTarget) -> Unit,
) {
    val catalog = input.catalog
    val uiState = input.uiState
    val state = input.state
    val scroll = input.chrome.scroll
    val navigation = input.chrome.navigation
    val adjacent = catalog.adjacentUnits(unit.unitId)
    val playback = rememberParashaPlayback(unit, uiState, state)
    TiqqunLoadEffect(unit, uiState, scroll.readingModes.scrollEnabled)
    ParashaReaderContent(
        unit = unit,
        listState = remember(scroll, unit.unitId) { scroll.readerFor(unit.unitId) },
        data = ParashaReaderData(
            adjacent = adjacent,
            rows = uiState.rows,
            rowsLoading = uiState.selectedUnitId != unit.unitId || uiState.rowsLoading,
            aliyahCustom = uiState.aliyahCustom,
            haftaraCustom = uiState.haftaraCustom,
            playback = playback.data,
            tiqqun = uiState.tiqqun,
        ),
        display = parashaReaderDisplay(state, uiState.taamimTable, input.chrome.layout, scroll),
        callbacks = ParashaReaderCallbacks(
            onShowPicker = onShowPicker,
            onOpenPerek = { scroll.openPerek(it, navigation.onOpenPerek) },
            unitActions = parashaReaderActions(adjacent, navigation.onSelectParasha),
            customActions = ParashaCustomSelectionActions(
                onSelectAliyahCustom = uiState::selectAliyahCustom,
                onSelectHaftaraCustom = uiState::selectHaftaraCustom,
            ),
            onWeeklyParasha = {
                val target = resolveWeeklyParasha(
                    catalog,
                    jerusalemLearningDate(System.currentTimeMillis()),
                )
                if (target?.holidayName != null) {
                    onHolidayTarget(target)
                } else if (target != null && target.unitId != unit.unitId) {
                    navigation.onSelectParasha(target.unitId)
                }
            },
            onPlayUnit = playback::play,
        ),
    )
    playback.controller?.failure?.let { failure ->
        DivisionRecitationFailureDialog(failure) { playback.controller.clearFailure() }
    }
}

/** The scroll columns load only once the reader opens the scroll. */
@Composable
private fun TiqqunLoadEffect(unit: ParashaUnit, uiState: ParashaUiState, scrollEnabled: Boolean) {
    LaunchedEffect(unit, uiState, uiState.selectedUnitId, scrollEnabled) {
        if (scrollEnabled && uiState.selectedUnitId == unit.unitId) uiState.loadTiqqun(unit)
    }
}

/** Confirmation offered when a festival displaces the ordinary weekly reading. */
@Composable
internal fun WeeklyParashaHolidayDialog(
    target: WeeklyParashaTarget,
    activeUnitId: Int?,
    onNavigate: (Int) -> Unit,
    onDismiss: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        confirmButton = {
            TextButton(
                onClick = {
                    onDismiss()
                    if (target.unitId != activeUnitId) onNavigate(target.unitId)
                },
            ) {
                Text("עבור ל${target.readingTitle}")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("ביטול") }
        },
        title = { Text("פרשת השבוע") },
        text = {
            Text(
                "שבת ${target.holidayShabbatDate.orEmpty()} היא ${target.holidayName} " +
                    "ואין בה פרשת שבוע רגילה.\n" +
                    "הקריאה הבאה: ${target.readingTitle} (${target.shabbatDate}).",
            )
        },
    )
}
