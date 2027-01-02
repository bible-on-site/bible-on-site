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
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.parasha.ParashaCatalog
import com.tanah.daily929.dev.parasha.ParashaUnit
import com.tanah.daily929.dev.parasha.SpecialDayReading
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
/** The mutually exclusive reader targets resolved from the active route. */
internal class ParashaRouteResolution(
    val activeUnit: ParashaUnit?,
    val activeSpecial: SpecialDayReading?,
)

/** Resolved routes, catalog state, and shell services shared by the parasha screen sections. */
internal class ParashaScreenContext(
    val input: ParashaDestinationInput,
    val catalog: ParashaCatalog?,
    val uiState: ParashaUiState,
    val layout: ParashaLayout,
    val navigation: ParashaNavigation,
    val resolution: ParashaRouteResolution,
) {
    val state: ShellState get() = input.state
    val scroll: ParashaScrollState get() = input.state.parashaScroll
    val activeUnit: ParashaUnit? get() = resolution.activeUnit
    val activeSpecial: SpecialDayReading? get() = resolution.activeSpecial
}

/** Everything the shell destination hands down to the parasha screen. */
internal class ParashaDestinationInput(
    val parashaRoute: ShellRoute.ParashaReader?,
    val occasionRoute: ShellRoute.TiqqunOccasionReader?,
    val state: ShellState,
    val capsuleVisible: Boolean,
    val windowMetrics: ShellWindowMetrics,
    val navigator: com.tanah.daily929.dev.shell.ShellNavigator,
)

@Composable
internal fun ParashaScreen(
    input: ParashaDestinationInput,
    navigation: ParashaNavigation,
) {
    val state = input.state
    val scroll = remember(state) { state.parashaScroll }
    val uiState = rememberParashaUiState(state)
    LaunchedEffect(uiState, state.preferenceVersion) { uiState.refreshCustomsFromStore() }
    val loadedCatalog = uiState.catalog
    val activeUnit = rememberParashaActiveUnit(input.parashaRoute, loadedCatalog, state)
    val activeSpecial = remember(input.occasionRoute, loadedCatalog) {
        input.occasionRoute?.let { route -> loadedCatalog?.specialDay(route.slug) }
    }
    var pickerVisible by rememberSaveable(input.parashaRoute) { mutableStateOf(false) }
    var holidayWeeklyTarget by remember { mutableStateOf<WeeklyParashaTarget?>(null) }
    val layout = ParashaLayout(input.capsuleVisible, input.windowMetrics)
    val screen = ParashaScreenContext(
        input = input,
        catalog = loadedCatalog,
        uiState = uiState,
        layout = layout,
        navigation = navigation,
        resolution = ParashaRouteResolution(activeUnit, activeSpecial),
    )
    ParashaAnalytics(
        input.parashaRoute != null,
        input.occasionRoute != null,
        activeUnit,
        activeSpecial,
        uiState.catalogLoading,
    )
    ParashaRouteEffects(screen, scroll.selection)
    Box(modifier = Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing)) {
        ParashaContent(
            screen = screen,
            onShowPicker = { pickerVisible = true },
            onHolidayTarget = { holidayWeeklyTarget = it },
        )
    }
    ParashaOverlayDialogs(
        screen = screen,
        pickerVisible = pickerVisible,
        holidayWeeklyTarget = holidayWeeklyTarget,
        onPickerVisibleChange = { pickerVisible = it },
        onHolidayTargetHandled = { holidayWeeklyTarget = null },
    )
}

@Composable
private fun ParashaContent(
    screen: ParashaScreenContext,
    onShowPicker: () -> Unit,
    onHolidayTarget: (WeeklyParashaTarget) -> Unit,
) {
    val catalog = screen.catalog
    val uiState = screen.uiState
    val activeUnit = screen.activeUnit
    val activeSpecial = screen.activeSpecial
    when {
        uiState.catalogLoading -> ParashaLoadingState()
        catalog == null || !catalog.isAvailable -> ParashaUnavailableState()
        activeSpecial != null -> SpecialDayReaderScreen(
            reading = activeSpecial,
            uiState = uiState,
            display = parashaReaderDisplay(
                screen.state, uiState.taamimTable, screen.layout, screen.scroll, uiState.tiqqun,
            ),
        )
        activeUnit != null -> ParashaReaderHost(
            unit = activeUnit,
            input = ParashaReaderHostInput(
                catalog = catalog,
                uiState = uiState,
                state = screen.state,
                chrome = ParashaReaderChrome(screen.scroll, screen.layout, screen.navigation),
            ),
            onShowPicker = onShowPicker,
            onHolidayTarget = onHolidayTarget,
        )
        else -> ParashaListContent(
            catalog = catalog,
            listState = screen.scroll.catalog,
            layout = screen.layout,
            perekCatalog = screen.state.catalog,
            navigation = screen.navigation,
        )
    }
}

@Composable
private fun ParashaOverlayDialogs(
    screen: ParashaScreenContext,
    pickerVisible: Boolean,
    holidayWeeklyTarget: WeeklyParashaTarget?,
    onPickerVisibleChange: (Boolean) -> Unit,
    onHolidayTargetHandled: () -> Unit,
) {
    val catalog = screen.catalog
    val activeUnit = screen.activeUnit
    val navigation = screen.navigation
    if (pickerVisible && catalog != null && activeUnit != null) {
        ParashaUnitPickerDialog(catalog, activeUnit, onDismiss = { onPickerVisibleChange(false) }) { unitId ->
            onPickerVisibleChange(false)
            if (unitId != activeUnit.unitId) navigation.onSelectParasha(unitId)
        }
    }
    holidayWeeklyTarget?.let { target ->
        WeeklyParashaHolidayDialog(
            target = target,
            activeUnitId = activeUnit?.unitId,
            onNavigate = navigation.onSelectParasha,
            onDismiss = onHolidayTargetHandled,
        )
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
