package com.tanah.daily929.dev.shell

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import com.tanah.daily929.dev.analytics.AndroidAnalytics
import com.tanah.daily929.dev.analytics.AnalyticsScreen
import com.tanah.daily929.dev.analytics.AnalyticsScreens
import com.tanah.daily929.dev.navigation.ShellRoute

/**
 * Central shell-level descriptors for destinations that do not own a content
 * identity. Readers, division units, article/Tanahpedia detail routes,
 * preferences and the Masora reader return null because their self-reporters
 * resolve metadata or internal category state.
 */
internal fun analyticsScreenFor(route: ShellRoute): AnalyticsScreen? = when (route) {
    ShellRoute.Home -> AnalyticsScreens.forPage("HomePage")
    ShellRoute.HomeSearch -> AnalyticsScreens.forPage("HomeSearchPage")
    is ShellRoute.Scaffold -> analyticsScreenFor(route.destination)
    else -> null
}

/** Central report for routes whose full destination does not need asynchronous logical metadata. */
@Composable
internal fun ShellRouteAnalyticsEffect(route: ShellRoute) {
    LaunchedEffect(route) {
        analyticsScreenFor(route)?.let(AndroidAnalytics::report)
    }
}

private fun analyticsScreenFor(destination: ShellRoute.ScaffoldDestination): AnalyticsScreen? = when (destination) {
    ShellRoute.ScaffoldDestination.LEARNING_CALENDAR -> AnalyticsScreens.forPage("LearningCalendarPage")
    ShellRoute.ScaffoldDestination.PARASHA_LIST -> AnalyticsScreens.forPage("ParashaListPage")
    ShellRoute.ScaffoldDestination.MOADIM_LIST -> AnalyticsScreens.forPage("MoadimListPage")
    ShellRoute.ScaffoldDestination.TANAHPEDIA -> AnalyticsScreens.forPage("TanahpediaPage")
    ShellRoute.ScaffoldDestination.AUTHORS -> AnalyticsScreens.forPage("AuthorsPage")
    ShellRoute.ScaffoldDestination.BULLETIN -> AnalyticsScreens.forPage("DailyBulletinPage")
    ShellRoute.ScaffoldDestination.CONTACT -> AnalyticsScreens.forPage("ContactPage")
    ShellRoute.ScaffoldDestination.DONATIONS -> AnalyticsScreens.forPage("DonationsPage")
    ShellRoute.ScaffoldDestination.TERMS -> AnalyticsScreens.forPage("TosPage")
    ShellRoute.ScaffoldDestination.PREFERENCES -> null
    ShellRoute.ScaffoldDestination.BOOKMARKS -> AnalyticsScreens.forPage("BookmarksPage")
    ShellRoute.ScaffoldDestination.MASORA -> null
}
