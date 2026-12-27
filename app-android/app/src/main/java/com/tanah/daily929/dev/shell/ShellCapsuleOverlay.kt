package com.tanah.daily929.dev.shell

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.navigation.BackNavigationPolicy
import com.tanah.daily929.dev.preferences.AppPreferences

@Composable
internal fun isBackCapsuleVisible(state: ShellState): Boolean =
    remember(state.preferences, state.preferenceVersion) {
        state.preferences?.inAppBackButton == AppPreferences.IN_APP_BACK_SHOW
    }

@Composable
internal fun ShellCapsuleOverlay(
    state: ShellState,
    windowMetrics: ShellWindowMetrics,
    keepInPane: Boolean,
    onBack: () -> Unit,
    onHome: () -> Unit,
) {
    val visible = isBackCapsuleVisible(state)
    val backEnabled = BackNavigationPolicy.backEnabled(
        navigationHistoryPresent = state.navigationModel.canPop,
        transientSurfacePresent = state.indexPickerVisible,
    )
    val railVisible = ShellAdaptive.navigationRailVisible(windowMetrics)
    val hingePadding = if (keepInPane) {
        Modifier.hingeClearPadding(insetAdjustedWindowMetrics(windowMetrics))
    } else {
        Modifier
    }
    Box(
        modifier = Modifier
            .fillMaxSize()
            .windowInsetsPadding(WindowInsets.safeDrawing)
            .then(hingePadding)
            .padding(start = if (railVisible) ShellAdaptive.NAVIGATION_RAIL_WIDTH_DP.dp else 0.dp),
    ) {
        if (visible) {
            // In the forced-RTL shell, start is the physical right edge.
            CapsuleTopBar(
                backEnabled = backEnabled,
                onBack = onBack,
                onHome = onHome,
                modifier = Modifier
                    .align(Alignment.TopStart)
                    .padding(8.dp),
            )
        }
    }
}
