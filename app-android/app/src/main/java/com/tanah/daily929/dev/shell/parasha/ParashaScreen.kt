package com.tanah.daily929.dev.shell.parasha

import androidx.activity.compose.BackHandler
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
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.shell.ShellWindowMetrics
import com.tanah.daily929.dev.shell.automationResourceId

/**
 * Native `פרשה על הפרק` destination: hosts the 54-unit parasha list grouped by
 * Torah sefer and transitions into the parasha reader with live Aliyah and
 * Haftarah custom selectors. Degrades gracefully when the packaged database
 * carries no parasha reading units.
 */
@Composable
internal fun ParashaScreen(
    perekCatalog: PerekCatalog?,
    preferences: AppPreferences?,
    capsuleVisible: Boolean,
    windowMetrics: ShellWindowMetrics,
    onOpenPerek: (Int) -> Unit,
) {
    val context = LocalContext.current
    val uiState = remember(context, perekCatalog) { ParashaUiState(context, perekCatalog) }

    LaunchedEffect(uiState) {
        uiState.loadCatalog()
    }
    DisposableEffect(uiState) {
        onDispose { uiState.dispose() }
    }

    val activeUnit = uiState.selectedUnitId?.let { uiState.catalog?.getParasha(it) }
    BackHandler(enabled = activeUnit != null) {
        uiState.closeParasha()
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .windowInsetsPadding(WindowInsets.safeDrawing),
    ) {
        val loadedCatalog = uiState.catalog
        when {
            uiState.catalogLoading -> ParashaLoadingState()
            loadedCatalog == null || !loadedCatalog.isAvailable -> ParashaUnavailableState()
            activeUnit != null -> ParashaReaderContent(
                unit = activeUnit,
                adjacent = loadedCatalog.adjacentUnits(activeUnit.unitId),
                rows = uiState.rows,
                rowsLoading = uiState.rowsLoading,
                aliyahCustom = uiState.aliyahCustom,
                haftaraCustom = uiState.haftaraCustom,
                perekCatalog = perekCatalog,
                preferences = preferences,
                capsuleVisible = capsuleVisible,
                windowMetrics = windowMetrics,
                callbacks = ParashaReaderCallbacks(
                    onBackToList = uiState::closeParasha,
                    onSelectParasha = uiState::openParasha,
                    onSelectAliyahCustom = uiState::selectAliyahCustom,
                    onSelectHaftaraCustom = uiState::selectHaftaraCustom,
                    onOpenPerek = onOpenPerek,
                ),
            )
            else -> ParashaListContent(
                catalog = loadedCatalog,
                perekCatalog = perekCatalog,
                capsuleVisible = capsuleVisible,
                windowMetrics = windowMetrics,
                onSelectParasha = uiState::openParasha,
            )
        }
    }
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
