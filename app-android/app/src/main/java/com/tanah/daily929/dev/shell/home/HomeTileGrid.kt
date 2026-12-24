package com.tanah.daily929.dev.shell.home

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.shell.automationResourceId

/**
 * The Material 3 two-column destination grid with the contractual masora
 * reflow: hidden masora removes its tile and Tanahpedia spans the row;
 * enabling the preference reflows the grid live through recomposition.
 */
@Composable
internal fun HomeTileGrid(
    masoraVisible: Boolean,
    onTile: (ShellRoute.ScaffoldDestination) -> Unit,
    onIndexPicker: () -> Unit,
) {
    val tiles = HomeTiles.all.filter { masoraVisible || !it.isMasora }
    var index = 0
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        while (index < tiles.size) {
            val tile = tiles[index]
            if (spansFullRow(tile, masoraVisible)) {
                HomeTile(tile, Modifier.fillMaxWidth(), onTile, onIndexPicker)
                index++
            } else if (index + 1 < tiles.size && !spansFullRow(tiles[index + 1], masoraVisible)) {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    HomeTile(tile, Modifier.weight(1f), onTile, onIndexPicker)
                    HomeTile(tiles[index + 1], Modifier.weight(1f), onTile, onIndexPicker)
                }
                index += 2
            } else {
                HomeTile(tile, Modifier.fillMaxWidth(), onTile, onIndexPicker)
                index++
            }
        }
    }
}

/** The specified Tanahpedia reflow rule. */
private fun spansFullRow(tile: HomeTiles.Tile, masoraVisible: Boolean): Boolean =
    tile.destination == ShellRoute.ScaffoldDestination.TANAHPEDIA && !masoraVisible

@Composable
private fun HomeTile(
    tile: HomeTiles.Tile,
    modifier: Modifier,
    onTile: (ShellRoute.ScaffoldDestination) -> Unit,
    onIndexPicker: () -> Unit,
) {
    Surface(
        modifier = modifier
            .heightIn(min = 84.dp)
            .automationResourceId(tile.automationId, tile.heading)
            .clickable(role = Role.Button) {
                val destination = tile.destination
                if (destination == null) {
                    onIndexPicker()
                } else {
                    onTile(destination)
                }
            },
        shape = MaterialTheme.shapes.medium,
        color = MaterialTheme.colorScheme.surfaceVariant,
    ) {
        Column(modifier = Modifier.padding(14.dp)) {
            Text(
                text = tile.heading,
                color = MaterialTheme.colorScheme.onSurface,
                style = MaterialTheme.typography.titleMedium,
            )
            if (tile.subtitle.isNotEmpty()) {
                Spacer(modifier = Modifier.height(3.dp))
                Text(
                    text = tile.subtitle,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    style = MaterialTheme.typography.bodySmall,
                )
            }
        }
    }
}
