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
import com.tanah.daily929.dev.analytics.AnalyticsScreens
import com.tanah.daily929.dev.analytics.AnalyticsVisit
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.parasha.ParashaCatalog
import com.tanah.daily929.dev.parasha.ParashaUnit
import com.tanah.daily929.dev.parasha.WeeklyParashaTarget
import com.tanah.daily929.dev.reader.text.TaamimVariantsTable
import com.tanah.daily929.dev.shell.ShellState
import com.tanah.daily929.dev.shell.ShellWindowMetrics
import com.tanah.daily929.dev.shell.automationResourceId

/**
 * Native `פרשה על הפרק` destination: hosts either the 54-unit parasha list
 * (when [readerRoute] is null) or the parasha reader. Reader targets follow
 * the reference resolution order — explicit unit, target perek, then the
 * last-learnt resume unit. Route transitions live in the shell back stack so
 * capsule Back, system Back on all API levels, and returning from `פתח פרק`
 * preserve the active parasha.
 */
@Composable
internal fun ParashaScreen(
    readerRoute: ShellRoute.ParashaReader?,
    state: ShellState,
    capsuleVisible: Boolean,
    windowMetrics: ShellWindowMetrics,
    navigation: ParashaNavigation,
) {
    val scroll = remember(state) { state.parashaScroll }
    val uiState = rememberParashaUiState(state)
    LaunchedEffect(uiState, state.preferenceVersion) { uiState.refreshCustomsFromStore() }
    val loadedCatalog = uiState.catalog
    val activeUnit = rememberParashaActiveUnit(readerRoute, loadedCatalog, state)
    ParashaAnalytics(readerRoute != null, activeUnit, uiState.catalogLoading)
    val activeUnitId = activeUnit?.unitId
    LaunchedEffect(uiState, activeUnitId) {
        if (activeUnitId != null) uiState.openParasha(activeUnitId) else uiState.closeParasha()
    }
    ParashaSelectionEffects(state, scroll.selection, activeUnitId, uiState.haftaraCustom)

    var pickerVisible by rememberSaveable(readerRoute) { mutableStateOf(false) }
    var holidayWeeklyTarget by remember { mutableStateOf<WeeklyParashaTarget?>(null) }
    val layout = ParashaLayout(capsuleVisible, windowMetrics)
    Box(modifier = Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing)) {
        when {
            uiState.catalogLoading -> ParashaLoadingState()
            loadedCatalog == null || !loadedCatalog.isAvailable -> ParashaUnavailableState()
            activeUnit != null -> ParashaReaderHost(
                unit = activeUnit,
                input = ParashaReaderHostInput(
                    catalog = loadedCatalog,
                    uiState = uiState,
                    state = state,
                    chrome = ParashaReaderChrome(scroll, layout, navigation),
                ),
                onShowPicker = { pickerVisible = true },
                onHolidayTarget = { holidayWeeklyTarget = it },
            )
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
    holidayWeeklyTarget?.let { target ->
        WeeklyParashaHolidayDialog(
            target = target,
            activeUnitId = activeUnit?.unitId,
            onNavigate = navigation.onSelectParasha,
            onDismiss = { holidayWeeklyTarget = null },
        )
    }
}

/** Reports the resolved parasha reader once its canonical unit identity is available. */
@Composable
private fun ParashaAnalytics(
    readerActive: Boolean,
    activeUnit: ParashaUnit?,
    catalogLoading: Boolean,
) {
    val analyticsVisit = remember { AnalyticsVisit<Int>() }
    DisposableEffect(analyticsVisit) {
        analyticsVisit.begin()
        onDispose { analyticsVisit.end() }
    }
    LaunchedEffect(analyticsVisit, readerActive, activeUnit, catalogLoading) {
        if (!readerActive) return@LaunchedEffect
        val key = when {
            activeUnit != null -> activeUnit.unitId
            !catalogLoading -> 0
            else -> return@LaunchedEffect
        }
        analyticsVisit.report(key) {
            if (activeUnit != null) {
                AnalyticsScreens.forParasha(
                    activeUnit.unitId,
                    "$PARASHA_TITLE_PREFIX${activeUnit.heading}",
                    activeUnit.slug,
                )
            } else {
                AnalyticsScreens.forParasha(0, null, null)
            }
        }
    }
}

@Composable
private fun rememberParashaUiState(state: ShellState): ParashaUiState {
    val context = LocalContext.current
    val uiState = remember(context, state.catalog, state.preferenceStore) {
        ParashaUiState(context, state.catalog, state.preferenceStore)
    }
    LaunchedEffect(uiState) { uiState.loadCatalog() }
    DisposableEffect(uiState) { onDispose { uiState.dispose() } }
    return uiState
}

@Composable
private fun rememberParashaActiveUnit(
    readerRoute: ShellRoute.ParashaReader?,
    catalog: ParashaCatalog?,
    state: ShellState,
): ParashaUnit? {
    val lastLearntPerek = state.preferences?.lastLearntPerek
    return remember(readerRoute, catalog, lastLearntPerek) {
        if (readerRoute == null || catalog == null) {
            null
        } else {
            catalog.resolveUnit(
                unitId = readerRoute.unitId,
                targetPerekId = readerRoute.perekId,
                lastLearntPerek = lastLearntPerek,
            )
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
internal fun parashaReaderDisplay(
    state: ShellState,
    taamimTable: TaamimVariantsTable?,
    layout: ParashaLayout,
    scroll: ParashaScrollState,
    tiqqun: TiqqunState,
): ParashaDisplay {
    val preferences = state.preferences
    val inputs = remember(preferences, taamimTable, state.preferenceVersion) {
        parashaDisplayInputs(preferences, taamimTable)
    }
    val interaction = ParashaReaderInteraction(scroll.readingModes, scroll.selection, tiqqun)
    return ParashaDisplay(state.catalog, preferences, inputs, layout, interaction)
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
private const val COPY_UNAVAILABLE_BODY =
    "מאגר התוכן המותקן אינו כולל יחידות קריאה לפרשת השבוע."
private const val PARASHA_TITLE_PREFIX = "פרשת "
