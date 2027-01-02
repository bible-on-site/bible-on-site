package com.tanah.daily929.dev.shell.parasha

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import com.tanah.daily929.dev.analytics.AnalyticsScreens
import com.tanah.daily929.dev.analytics.AnalyticsVisit
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.parasha.ParashaCatalog
import com.tanah.daily929.dev.parasha.ParashaUnit
import com.tanah.daily929.dev.parasha.SpecialDayReading
import com.tanah.daily929.dev.shell.ShellState

@Composable
internal fun ParashaRouteEffects(
    screen: ParashaScreenContext,
    selection: ParashaSelection,
) {
    val uiState = screen.uiState
    val activeUnitId = screen.activeUnit?.unitId
    val activeSpecialSlug = screen.activeSpecial?.occasion?.slug
    LaunchedEffect(uiState, activeUnitId, activeSpecialSlug) {
        when {
            activeUnitId != null -> uiState.openParasha(activeUnitId)
            activeSpecialSlug != null -> uiState.openSpecialDay(activeSpecialSlug)
            else -> uiState.closeParasha()
        }
    }
    ParashaSelectionEffects(screen.state, selection, activeUnitId, uiState.haftaraCustom)
}

/** Reports the resolved parasha reader once its canonical unit identity is available. */
@Composable
internal fun ParashaAnalytics(
    parashaReaderActive: Boolean,
    occasionReaderActive: Boolean,
    activeUnit: ParashaUnit?,
    activeSpecial: SpecialDayReading?,
    catalogLoading: Boolean,
) {
    val analyticsVisit = remember { AnalyticsVisit<String>() }
    DisposableEffect(analyticsVisit) {
        analyticsVisit.begin()
        onDispose { analyticsVisit.end() }
    }
    LaunchedEffect(
        analyticsVisit, parashaReaderActive, occasionReaderActive, activeUnit, activeSpecial, catalogLoading,
    ) {
        if (!parashaReaderActive && !occasionReaderActive) return@LaunchedEffect
        val key = when {
            activeSpecial != null -> "special:${activeSpecial.occasion.slug}"
            activeUnit != null -> "parasha:${activeUnit.unitId}"
            !catalogLoading -> "unresolved"
            else -> return@LaunchedEffect
        }
        analyticsVisit.report(key) {
            when {
                activeSpecial != null -> AnalyticsScreens.forTiqqunOccasion(
                    activeSpecial.occasion.slug,
                    activeSpecial.occasion.name,
                )
                activeUnit != null -> AnalyticsScreens.forParasha(
                    activeUnit.unitId,
                    "$PARASHA_TITLE_PREFIX${activeUnit.heading}",
                    activeUnit.slug,
                )
                occasionReaderActive -> AnalyticsScreens.forTiqqunOccasion(null, null)
                else -> AnalyticsScreens.forParasha(0, null, null)
            }
        }
    }
}

@Composable
internal fun rememberParashaUiState(state: ShellState): ParashaUiState {
    val context = LocalContext.current
    val uiState = remember(context, state.catalog, state.preferenceStore) {
        ParashaUiState(context, state.catalog, state.preferenceStore)
    }
    LaunchedEffect(uiState) { uiState.loadCatalog() }
    DisposableEffect(uiState) { onDispose { uiState.dispose() } }
    return uiState
}

@Composable
internal fun rememberParashaActiveUnit(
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
internal fun ParashaSelectionEffects(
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


internal const val PARASHA_TITLE_PREFIX = "פרשת "
