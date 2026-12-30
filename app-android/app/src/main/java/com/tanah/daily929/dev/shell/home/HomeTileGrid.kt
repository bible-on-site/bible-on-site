package com.tanah.daily929.dev.shell.home

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.shell.automationResourceId

/**
 * The Material 3 destination grid with the contractual masora reflow: hidden
 * masora removes its tile and Tanahpedia spans the row. Compact windows keep
 * the reference two-column layout exactly; medium and expanded windows reuse
 * the same tiles in wider adaptive rows without changing their automation ids.
 */
@Composable
internal fun HomeTileGrid(
    masoraVisible: Boolean,
    columns: Int,
    onTile: (ShellRoute.ScaffoldDestination) -> Unit,
    onIndexPicker: () -> Unit,
) {
    val tiles = HomeTiles.all.filter { masoraVisible || !it.isMasora }
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (columns <= COMPACT_COLUMNS) {
            CompactTileRows(tiles, masoraVisible, onTile, onIndexPicker)
        } else {
            AdaptiveTileRows(tiles, masoraVisible, columns, onTile, onIndexPicker)
        }
    }
}

@Composable
private fun CompactTileRows(
    tiles: List<HomeTiles.Tile>,
    masoraVisible: Boolean,
    onTile: (ShellRoute.ScaffoldDestination) -> Unit,
    onIndexPicker: () -> Unit,
) {
    var index = 0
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
            index += COMPACT_COLUMNS
        } else {
            HomeTile(tile, Modifier.fillMaxWidth(), onTile, onIndexPicker)
            index++
        }
    }
}

@Composable
private fun AdaptiveTileRows(
    tiles: List<HomeTiles.Tile>,
    masoraVisible: Boolean,
    columns: Int,
    onTile: (ShellRoute.ScaffoldDestination) -> Unit,
    onIndexPicker: () -> Unit,
) {
    var index = 0
    while (index < tiles.size) {
        val tile = tiles[index]
        if (spansFullRow(tile, masoraVisible)) {
            HomeTile(tile, Modifier.fillMaxWidth(), onTile, onIndexPicker)
            index++
        } else {
            val rowTiles = mutableListOf<HomeTiles.Tile>()
            while (
                index < tiles.size &&
                rowTiles.size < columns &&
                !spansFullRow(tiles[index], masoraVisible)
            ) {
                rowTiles.add(tiles[index])
                index++
            }
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                for (rowTile in rowTiles) {
                    HomeTile(rowTile, Modifier.weight(1f), onTile, onIndexPicker)
                }
                repeat(columns - rowTiles.size) {
                    Spacer(modifier = Modifier.weight(1f))
                }
            }
        }
    }
}

/** The specified Tanahpedia reflow rule. */
private fun spansFullRow(tile: HomeTiles.Tile, masoraVisible: Boolean): Boolean =
    tile.hero != null || (tile.destination == ShellRoute.ScaffoldDestination.TANAHPEDIA && !masoraVisible)

@Composable
private fun HomeTile(
    tile: HomeTiles.Tile,
    modifier: Modifier,
    onTile: (ShellRoute.ScaffoldDestination) -> Unit,
    onIndexPicker: () -> Unit,
) {
    val hero = tile.hero
    val colors = MaterialTheme.colorScheme
    Surface(
        modifier = modifier
            .heightIn(min = if (hero == null) 112.dp else 180.dp)
            .automationResourceId(tile.automationId, tile.heading)
            .clickable(role = Role.Button) {
                val destination = tile.destination
                if (destination == null) {
                    onIndexPicker()
                } else {
                    onTile(destination)
                }
            },
        shape = if (hero == null) MaterialTheme.shapes.medium else MaterialTheme.shapes.extraLarge,
        color = if (hero == null) colors.surfaceVariant else colors.primaryContainer,
        contentColor = if (hero == null) colors.onSurfaceVariant else colors.onPrimaryContainer,
    ) {
        if (hero != null) {
            HomeHeroContents(tile, hero)
        } else {
            Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Icon(tile.icon.vector, contentDescription = null, tint = colors.primary)
                Text(tile.heading, color = colors.onSurface, style = MaterialTheme.typography.titleMedium)
                if (tile.subtitle.isNotEmpty()) {
                    Text(tile.subtitle, style = MaterialTheme.typography.bodySmall)
                }
            }
        }
    }
}

@Composable
private fun HomeHeroContents(tile: HomeTiles.Tile, hero: HomeTiles.Hero) {
    Column(
        modifier = Modifier.padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterVertically),
    ) {
        Row(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(tile.icon.vector, contentDescription = null)
            hero.badge?.let {
                Text(
                    text = "ט\"ו",
                    modifier = Modifier.clearAndSetSemantics {},
                    style = MaterialTheme.typography.labelLarge,
                )
                Text(it, style = MaterialTheme.typography.labelLarge)
            }
        }
        Text(tile.heading, style = MaterialTheme.typography.headlineSmall)
        Text(tile.subtitle, style = MaterialTheme.typography.bodyMedium)
        Surface(
            shape = MaterialTheme.shapes.large,
            color = MaterialTheme.colorScheme.primary,
        ) {
            Row(
                modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(hero.cta, style = MaterialTheme.typography.labelLarge)
                Icon(HomeIcon.Arrow.vector, contentDescription = null, modifier = Modifier.size(16.dp))
            }
        }
    }
}

private const val COMPACT_COLUMNS = 2
