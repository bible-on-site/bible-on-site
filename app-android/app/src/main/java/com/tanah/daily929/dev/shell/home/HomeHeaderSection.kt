package com.tanah.daily929.dev.shell.home

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.shell.automationResourceId
import com.tanah.daily929.dev.shell.ShellCopy

/**
 * The Material 3 home header band: wordmark and preferences affordance,
 * the tappable global-search fake field, and the hero tagline. The field is
 * intentionally not editable — one tap pushes the search host.
 */
@Composable
internal fun HomeHeaderSection(
    onPreferences: () -> Unit,
    onSearch: () -> Unit,
) {
    Column {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = ShellCopy.WORDMARK,
                color = MaterialTheme.colorScheme.onSurface,
                style = MaterialTheme.typography.titleLarge,
            )
            TextButton(
                onClick = onPreferences,
                modifier = Modifier
                    .automationResourceId("HomePreferences", ShellCopy.PREFERENCES),
            ) {
                Text(ShellCopy.PREFERENCES)
            }
        }
        Spacer(modifier = Modifier.height(18.dp))
        Surface(
            modifier = Modifier
                .fillMaxWidth()
                .height(48.dp)
                .automationResourceId("HomeGlobalSearch", ShellCopy.SEARCH_PLACEHOLDER)
                .clickable(role = Role.Button, onClick = onSearch),
            shape = MaterialTheme.shapes.extraLarge,
            color = MaterialTheme.colorScheme.surfaceVariant,
        ) {
            Row(
                modifier = Modifier.padding(horizontal = 18.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = ShellCopy.SEARCH_PLACEHOLDER,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    style = MaterialTheme.typography.bodyLarge,
                )
            }
        }
        Spacer(modifier = Modifier.height(22.dp))
        HomeHero()
    }
}

@Composable
private fun HomeHero() {
    Text(
        text = ShellCopy.HERO_TODAY,
        color = MaterialTheme.colorScheme.primary,
        style = MaterialTheme.typography.labelMedium,
    )
    Text(
        text = ShellCopy.HERO_LINE_ONE,
        color = MaterialTheme.colorScheme.onSurface,
        style = MaterialTheme.typography.displayMedium,
    )
    Text(
        text = ShellCopy.HERO_LINE_TWO,
        color = MaterialTheme.colorScheme.onSurface,
        style = MaterialTheme.typography.displayMedium,
    )
}
