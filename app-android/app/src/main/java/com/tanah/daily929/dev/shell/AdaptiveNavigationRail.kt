package com.tanah.daily929.dev.shell

import androidx.compose.foundation.layout.Spacer
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationRail
import androidx.compose.material3.NavigationRailItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.style.TextAlign
import com.tanah.daily929.dev.navigation.ShellRoute

/**
 * Medium and expanded window navigation chrome. The rail is additive adaptive
 * navigation only: route ownership, Back consumption, deep links, and process
 * restoration remain in the shell's existing navigator and pipeline.
 */
@Composable
internal fun AdaptiveNavigationRail(
    currentRoute: ShellRoute,
    onHome: () -> Unit,
    onSearch: () -> Unit,
    onIndexPicker: () -> Unit,
    onPreferences: () -> Unit,
    modifier: Modifier = Modifier,
) {
    NavigationRail(
        modifier = modifier.automationResourceId("AdaptiveNavigationRail", RAIL_DESCRIPTION),
        containerColor = MaterialTheme.colorScheme.surface,
    ) {
        Spacer(modifier = Modifier.weight(1f))
        AdaptiveRailItem(
            automationId = "AdaptiveNavHome",
            icon = "ב",
            label = "בית",
            selected = currentRoute is ShellRoute.Home,
            onClick = onHome,
        )
        AdaptiveRailItem(
            automationId = "AdaptiveNavSearch",
            icon = "ח",
            label = "חיפוש",
            selected = currentRoute is ShellRoute.HomeSearch,
            onClick = onSearch,
        )
        AdaptiveRailItem(
            automationId = "AdaptiveNavIndex",
            icon = "929",
            label = "פרקים",
            selected = false,
            onClick = onIndexPicker,
        )
        AdaptiveRailItem(
            automationId = "AdaptiveNavPreferences",
            icon = "ה",
            label = "העדפות",
            selected = currentRoute is ShellRoute.Scaffold &&
                currentRoute.destination == ShellRoute.ScaffoldDestination.PREFERENCES,
            onClick = onPreferences,
        )
        Spacer(modifier = Modifier.weight(1f))
    }
}

@Composable
private fun AdaptiveRailItem(
    automationId: String,
    icon: String,
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
) {
    NavigationRailItem(
        selected = selected,
        onClick = onClick,
        modifier = Modifier.automationResourceId(automationId, label),
        icon = {
            Text(
                text = icon,
                color = if (selected) {
                    MaterialTheme.colorScheme.onSecondaryContainer
                } else {
                    MaterialTheme.colorScheme.onSurfaceVariant
                },
                style = MaterialTheme.typography.titleSmall,
                textAlign = TextAlign.Center,
                modifier = Modifier.clearAndSetSemantics {},
            )
        },
        label = {
            Text(
                text = label,
                style = MaterialTheme.typography.labelMedium,
                textAlign = TextAlign.Center,
            )
        },
    )
}

private const val RAIL_DESCRIPTION = "ניווט ראשי"
