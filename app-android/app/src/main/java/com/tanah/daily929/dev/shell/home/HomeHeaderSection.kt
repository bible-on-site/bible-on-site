package com.tanah.daily929.dev.shell.home

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.path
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
            Row(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(HomeIcon.Book.vector, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                Text(
                    text = ShellCopy.WORDMARK,
                    color = MaterialTheme.colorScheme.onSurface,
                    style = MaterialTheme.typography.titleLarge,
                )
            }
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
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Icon(
                    SearchIcon,
                    contentDescription = null,
                    modifier = Modifier.size(20.dp),
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                )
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

private val SearchIcon = ImageVector.Builder("Search", 24.dp, 24.dp, 24f, 24f).apply {
    path(fill = SolidColor(Color.Black)) {
        moveTo(15.5f, 14f)
        horizontalLineTo(14.71f)
        lineTo(14.43f, 13.73f)
        curveTo(15.41f, 12.59f, 16f, 11.11f, 16f, 9.5f)
        curveTo(16f, 5.91f, 13.09f, 3f, 9.5f, 3f)
        curveTo(5.91f, 3f, 3f, 5.91f, 3f, 9.5f)
        curveTo(3f, 13.09f, 5.91f, 16f, 9.5f, 16f)
        curveTo(11.11f, 16f, 12.59f, 15.41f, 13.73f, 14.43f)
        lineTo(14f, 14.71f)
        verticalLineTo(15.5f)
        lineTo(19f, 20.49f)
        lineTo(20.49f, 19f)
        close()
        moveTo(9.5f, 14f)
        curveTo(7.01f, 14f, 5f, 11.99f, 5f, 9.5f)
        curveTo(5f, 7.01f, 7.01f, 5f, 9.5f, 5f)
        curveTo(11.99f, 5f, 14f, 7.01f, 14f, 9.5f)
        curveTo(14f, 11.99f, 11.99f, 14f, 9.5f, 14f)
        close()
    }
}.build()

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
