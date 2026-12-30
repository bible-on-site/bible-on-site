package com.tanah.daily929.dev.shell

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.tanah.daily929.dev.navigation.BackNavigationPolicy
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.shell.theme.ActionStrokeDark
import com.tanah.daily929.dev.shell.theme.ActionStrokeLight
import com.tanah.daily929.dev.shell.theme.ActionSurfaceDark
import com.tanah.daily929.dev.shell.theme.MauiAccentOnDark
import com.tanah.daily929.dev.shell.theme.MauiPrimary
import com.tanah.daily929.dev.shell.theme.ShellCanvasDark
import com.tanah.daily929.dev.shell.theme.TopBarSeparatorDark
import com.tanah.daily929.dev.shell.theme.TopBarSeparatorLight

/** Android hides only the Back segment on an explicit Hide; Home never disappears. */
internal fun isCapsuleBackVisible(inAppBackButton: Int?): Boolean =
    inAppBackButton != AppPreferences.IN_APP_BACK_HIDE

internal const val TOP_BAR_HEIGHT_DP = 72

@Composable
internal fun ShellCapsuleOverlay(
    state: ShellState,
    windowMetrics: ShellWindowMetrics,
    keepInPane: Boolean,
    onBack: () -> Unit,
    onHome: () -> Unit,
) {
    val backEnabled = BackNavigationPolicy.backEnabled(
        navigationHistoryPresent = state.navigationModel.canPop,
        transientSurfacePresent = state.indexPickerVisible,
    )
    val railVisible = ShellAdaptive.navigationRailVisible(windowMetrics)
    val backVisible = remember(state.preferences, state.preferenceVersion) {
        isCapsuleBackVisible(state.preferences?.inAppBackButton)
    }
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
        val darkTheme = isSystemInDarkTheme()
        TopBarBand(darkTheme)
        val title = remember(state.navigationVersion, state.capsuleTitleOverride) {
            state.capsuleTitleOverride ?: capsuleRouteTitle(state.navigationModel.currentRoute())
        }
        if (title != null) {
            val preferencesRoute = state.navigationModel.currentRoute().let {
                it is ShellRoute.Scaffold && it.destination == ShellRoute.ScaffoldDestination.PREFERENCES
            }
            CapsuleTitlePill(
                title = title,
                darkTheme = darkTheme,
                preferencesAutomation = preferencesRoute,
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .padding(start = 124.dp, end = 64.dp, top = 8.dp),
            )
        }
        // In the forced-RTL shell, start is the physical right edge.
        CapsuleTopBar(
            backEnabled = backEnabled,
            onBack = onBack,
            onHome = onHome,
            backVisible = backVisible,
            modifier = Modifier
                .align(Alignment.TopStart)
                .padding(8.dp),
        )
    }
}

@Composable
private fun TopBarBand(darkTheme: Boolean) {
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(TOP_BAR_HEIGHT_DP.dp)
            .background(if (darkTheme) ShellCanvasDark else Color.White),
    ) {
        Box(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .height(1.dp)
                .background(if (darkTheme) TopBarSeparatorDark else TopBarSeparatorLight),
        )
    }
}

@Composable
private fun CapsuleTitlePill(
    title: String,
    darkTheme: Boolean,
    preferencesAutomation: Boolean,
    modifier: Modifier = Modifier,
) {
    Surface(
        modifier = modifier
            .fillMaxWidth()
            .height(52.dp)
            .then(
                if (preferencesAutomation) {
                    Modifier.automationResourceId("PreferencesTitle", title)
                } else {
                    Modifier
                },
            ),
        shape = RoundedCornerShape(16.dp),
        color = if (darkTheme) ActionSurfaceDark else Color.White,
        border = BorderStroke(1.dp, if (darkTheme) ActionStrokeDark else ActionStrokeLight),
    ) {
        Box(contentAlignment = Alignment.Center) {
            Text(
                text = title,
                color = if (darkTheme) MauiAccentOnDark else MauiPrimary,
                fontSize = 16.sp,
                textAlign = TextAlign.Center,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/** Static MAUI page titles for routes whose native surface does not own the capsule center itself. */
internal fun capsuleRouteTitle(route: ShellRoute): String? = when (route) {
    is ShellRoute.Scaffold -> when (route.destination) {
        ShellRoute.ScaffoldDestination.LEARNING_CALENDAR -> "לוח לימוד יומי"
        ShellRoute.ScaffoldDestination.PARASHA_LIST -> "פרשה על הפרק"
        ShellRoute.ScaffoldDestination.MOADIM_LIST -> "מועדים על הפרק"
        ShellRoute.ScaffoldDestination.BULLETIN -> "עלון יומי"
        ShellRoute.ScaffoldDestination.CONTACT -> "יצירת קשר"
        ShellRoute.ScaffoldDestination.DONATIONS -> "תרומות"
        ShellRoute.ScaffoldDestination.TERMS -> "תנאי שימוש ופרטיות"
        ShellRoute.ScaffoldDestination.PREFERENCES -> "העדפות"
        ShellRoute.ScaffoldDestination.BOOKMARKS -> "סימניות"
        else -> null
    }
    else -> null
}
