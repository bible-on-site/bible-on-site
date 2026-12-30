package com.tanah.daily929.dev.shell.parasha

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.reader.text.TaamimVariantsTable
import com.tanah.daily929.dev.shell.ShellState
import com.tanah.daily929.dev.shell.ShellWindowMetrics
import com.tanah.daily929.dev.shell.automationResourceId

/**
 * Native `פרשה על הפרק` destination: hosts either the 54-unit parasha list
 * (when [selectedUnitId] is null) or the parasha reader for [selectedUnitId].
 * Route transitions live in the shell back stack so capsule Back, system Back
 * on all API levels, and returning from `פתח פרק` preserve the active parasha.
 */
@Composable
internal fun ParashaScreen(
    selectedUnitId: Int?,
    state: ShellState,
    capsuleVisible: Boolean,
    windowMetrics: ShellWindowMetrics,
    navigation: ParashaNavigation,
) {
    val context = LocalContext.current
    val perekCatalog = state.catalog
    val scroll = remember(state) { state.parashaScroll }
    val uiState = remember(context, perekCatalog, state.preferenceStore) {
        ParashaUiState(context, perekCatalog, state.preferenceStore)
    }

    LaunchedEffect(uiState) { uiState.loadCatalog() }
    LaunchedEffect(uiState, state.preferenceVersion) { uiState.refreshCustomsFromStore() }
    LaunchedEffect(uiState, selectedUnitId, uiState.catalog) {
        if (selectedUnitId != null) uiState.openParasha(selectedUnitId) else uiState.closeParasha()
    }
    DisposableEffect(uiState) { onDispose { uiState.dispose() } }
    ParashaSelectionEffects(state, scroll.selection, selectedUnitId, uiState.haftaraCustom)

    val loadedCatalog = uiState.catalog
    val activeUnit = selectedUnitId?.let { loadedCatalog?.getParasha(it) }
    var pickerVisible by rememberSaveable(selectedUnitId) { mutableStateOf(false) }
    val layout = ParashaLayout(capsuleVisible, windowMetrics)
    Box(modifier = Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing)) {
        when {
            uiState.catalogLoading -> ParashaLoadingState()
            loadedCatalog == null || !loadedCatalog.isAvailable -> ParashaUnavailableState()
            activeUnit != null -> {
                val adjacent = loadedCatalog.adjacentUnits(activeUnit.unitId)
                ParashaReaderContent(
                    unit = activeUnit,
                    listState = remember(scroll, activeUnit.unitId) { scroll.readerFor(activeUnit.unitId) },
                    data = ParashaReaderData(
                        adjacent = adjacent,
                        rows = uiState.rows,
                        rowsLoading = uiState.selectedUnitId != activeUnit.unitId || uiState.rowsLoading,
                        aliyahCustom = uiState.aliyahCustom,
                        haftaraCustom = uiState.haftaraCustom,
                    ),
                    display = parashaReaderDisplay(state, uiState.taamimTable, layout, scroll),
                    callbacks = ParashaReaderCallbacks(
                        onShowPicker = { pickerVisible = true },
                        onOpenPerek = { scroll.openPerek(it, navigation.onOpenPerek) },
                        unitActions = parashaReaderActions(adjacent, navigation.onSelectParasha),
                        onSelectAliyahCustom = uiState::selectAliyahCustom,
                        onSelectHaftaraCustom = uiState::selectHaftaraCustom,
                    ),
                )
            }
            else -> ParashaListContent(
                catalog = loadedCatalog,
                listState = scroll.catalog,
                layout = layout,
                onSelectParasha = navigation.onSelectParasha,
            )
        }
    }
    if (pickerVisible && loadedCatalog != null && activeUnit != null) {
        ParashaUnitPickerDialog(loadedCatalog, activeUnit, onDismiss = { pickerVisible = false }) { unitId ->
            pickerVisible = false
            if (unitId != activeUnit.unitId) navigation.onSelectParasha(unitId)
        }
    }
}

/**
 * The selection survives a visit to a perek, but not the unit list, another unit
 * or another Haftarah custom. Back clears it before leaving the reader.
 */
@Composable
private fun ParashaSelectionEffects(
    state: ShellState,
    selection: ParashaSelection,
    selectedUnitId: Int?,
    haftaraCustom: String,
) {
    LaunchedEffect(selection, selectedUnitId, haftaraCustom) {
        if (selectedUnitId != null) selection.bind(selectedUnitId, haftaraCustom) else selection.clear()
    }
    DisposableEffect(state, selection) {
        val dismiss = {
            val active = selection.isActive
            selection.clear()
            active
        }
        state.dismissParashaSelection = dismiss
        onDispose {
            if (state.dismissParashaSelection === dismiss) state.dismissParashaSelection = null
        }
    }
}

@Composable
private fun parashaReaderDisplay(
    state: ShellState,
    taamimTable: TaamimVariantsTable?,
    layout: ParashaLayout,
    scroll: ParashaScrollState,
): ParashaDisplay {
    val preferences = state.preferences
    val inputs = remember(preferences, taamimTable, state.preferenceVersion) {
        parashaDisplayInputs(preferences, taamimTable)
    }
    return ParashaDisplay(state.catalog, preferences, inputs, layout, scroll.readingModes, scroll.selection)
}

@Composable
private fun ParashaLoadingState() {
    Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        CircularProgressIndicator()
    }
}

@Composable
private fun ParashaUnavailableState() {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .padding(24.dp)
            .automationResourceId("ParashaUnavailableState", COPY_UNAVAILABLE_TITLE),
        contentAlignment = Alignment.Center,
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(
                text = COPY_UNAVAILABLE_TITLE,
                style = MaterialTheme.typography.titleMedium,
                color = MaterialTheme.colorScheme.onBackground,
                modifier = Modifier.semantics { heading() },
            )
            Spacer(modifier = Modifier.height(8.dp))
            Text(
                text = COPY_UNAVAILABLE_BODY,
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

private const val COPY_UNAVAILABLE_TITLE = "פרשה על הפרק אינה זמינה"
private const val COPY_UNAVAILABLE_BODY = "מאגר התוכן המותקן אינו כולל יחידות קריאה לפרשת השבוע."
