package com.tanah.daily929.dev.shell.preferences

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import com.tanah.daily929.dev.analytics.AnalyticsScreen
import com.tanah.daily929.dev.analytics.AnalyticsVisit

internal const val PREFERENCES_SCREEN_TITLE = "העדפות"

private data class PreferencesAnalyticsKey(val category: PreferencesCategory?)

/** Reports overview/category transitions inside the single shell preferences destination. */
@Composable
internal fun PreferencesAnalytics(navigation: PreferencesCategoryNavigation) {
    val analyticsVisit = remember { AnalyticsVisit<PreferencesAnalyticsKey>() }
    DisposableEffect(analyticsVisit) {
        analyticsVisit.begin()
        onDispose { analyticsVisit.end() }
    }
    LaunchedEffect(analyticsVisit, navigation) {
        // Startup download handoffs mutate the restored category from another
        // first-frame effect. Read the snapshot only after that settling turn
        // so a category deep handoff does not spend its visit on a transitional
        // overview the user did not actually browse.
        withFrameNanos { }
        snapshotFlow { navigation.selectedCategory }.collect { selectedCategory ->
            analyticsVisit.report(PreferencesAnalyticsKey(selectedCategory)) {
                analyticsScreenForPreferenceCategory(selectedCategory)
            }
        }
    }
}

/** App-only analytics identities for the preference overview and each full-screen category. */
internal fun analyticsScreenForPreferenceCategory(category: PreferencesCategory?): AnalyticsScreen {
    val family = when (category) {
        null -> "PreferencesPage"
        PreferencesCategory.PACKS -> "ExtensionPacksPage"
        PreferencesCategory.QRIYNOT -> "RecitationPreferencesPage"
        PreferencesCategory.PEREK -> "PerekPreferencesPage"
        PreferencesCategory.DISPLAY -> "DisplayPreferencesPage"
        PreferencesCategory.SOUND -> "SoundPreferencesPage"
        PreferencesCategory.BOOKMARKS -> "BookmarksPreferencesPage"
        PreferencesCategory.SUPPORT -> "SupportPreferencesPage"
    }
    return AnalyticsScreen(
        name = category?.title ?: PREFERENCES_SCREEN_TITLE,
        screenClass = family,
        screenType = family,
    )
}
