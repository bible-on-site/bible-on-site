package com.tanah.daily929.dev.shell.home

import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.shell.FluentGlyph
import com.tanah.daily929.dev.shell.automationResourceId

private const val HERO_WATERMARK_ROTATION = -14f
private const val HERO_WATERMARK_ALPHA = 0.12f
private const val HERO_BADGE_RING_ALPHA = 0.13f
private const val HERO_BADGE_ROTATION = 12f
private const val HERO_BADGE_ALPHA = 0.16f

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
    Column(verticalArrangement = Arrangement.spacedBy(20.dp)) {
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
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                HomeTile(tile, Modifier.weight(1f), onTile, onIndexPicker)
                HomeTile(tiles[index + 1], Modifier.weight(1f), onTile, onIndexPicker)
            }
            index += COMPACT_COLUMNS
        } else {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                HomeTile(tile, Modifier.weight(1f), onTile, onIndexPicker)
                Spacer(modifier = Modifier.weight(1f))
            }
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
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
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

internal data class HomeTilePalette(
    val background: Color,
    val foreground: Color,
    val secondary: Color,
    val icon: Color,
    val actionBackground: Color,
    val actionForeground: Color,
)

private val HomeNavy = HomeBrandColors.navy
private val HomeBrightBlue = HomeBrandColors.brightBlue
private val HomeDarkSurface = HomeBrandColors.navy

/** The exact light/dark home-tile palette catalogued by the MAUI home XAML. */
internal fun homeTilePalette(tile: HomeTiles.Tile, dark: Boolean): HomeTilePalette = when {
    tile.hero?.badge == null && tile.hero != null -> HomeTilePalette(
        background = HomeNavy,
        foreground = Color.White,
        secondary = Color.White,
        icon = Color.White,
        actionBackground = HomeBrightBlue,
        actionForeground = Color.White,
    )
    tile.hero != null -> HomeTilePalette(
        background = HomeBrightBlue,
        foreground = Color.White,
        secondary = Color.White,
        icon = Color.White,
        actionBackground = Color.White,
        actionForeground = HomeNavy,
    )
    tile.bright -> HomeTilePalette(
        background = HomeBrightBlue,
        foreground = Color.White,
        secondary = Color.White,
        icon = Color.White,
        actionBackground = HomeBrightBlue,
        actionForeground = Color.White,
    )
    dark -> HomeTilePalette(
        background = HomeDarkSurface,
        foreground = Color.White,
        secondary = Color.White,
        icon = Color.White,
        actionBackground = HomeBrightBlue,
        actionForeground = Color.White,
    )
    else -> HomeTilePalette(
        background = Color.White,
        foreground = HomeNavy,
        secondary = HomeNavy,
        icon = HomeBrightBlue,
        actionBackground = HomeBrightBlue,
        actionForeground = Color.White,
    )
}

@Composable
private fun HomeTile(
    tile: HomeTiles.Tile,
    modifier: Modifier,
    onTile: (ShellRoute.ScaffoldDestination) -> Unit,
    onIndexPicker: () -> Unit,
) {
    val hero = tile.hero
    val palette = homeTilePalette(tile, isSystemInDarkTheme())
    Surface(
        modifier = modifier
            .heightIn(min = if (hero == null) 164.dp else 222.dp)
            .automationResourceId(tile.automationId, tile.semanticDescription)
            .clickable(role = Role.Button) {
                val destination = tile.destination
                if (destination == null) {
                    onIndexPicker()
                } else {
                    onTile(destination)
                }
            },
        shape = RoundedCornerShape(if (hero == null) 24.dp else 28.dp),
        color = palette.background,
        contentColor = palette.foreground,
    ) {
        if (hero != null) {
            HomeHeroContents(tile, hero, palette)
        } else {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(18.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                FluentGlyph(
                    glyph = tile.icon.glyph,
                    color = palette.icon,
                    size = 29.sp,
                    modifier = Modifier.clearAndSetSemantics {},
                )
                Spacer(modifier = Modifier.weight(1f))
                Text(
                    tile.heading,
                    color = palette.foreground,
                    fontSize = tile.headingSizeSp.sp,
                    fontWeight = FontWeight.Bold,
                )
                if (tile.subtitle.isNotEmpty()) {
                    Text(
                        tile.subtitle,
                        color = palette.secondary.copy(alpha = SECONDARY_ALPHA),
                        fontSize = 13.sp,
                    )
                }
            }
        }
    }
}

@Composable
private fun HomeHeroContents(tile: HomeTiles.Tile, hero: HomeTiles.Hero, palette: HomeTilePalette) {
    Box(modifier = Modifier.fillMaxSize()) {
        HomeHeroDecoration(tile, hero)
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(22.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            hero.badge?.let {
                Text(
                    text = it,
                    color = palette.foreground,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.Bold,
                )
            }
            Text(
                tile.heading,
                color = palette.foreground,
                fontSize = tile.headingSizeSp.sp,
                fontWeight = FontWeight.Bold,
            )
            Text(
                tile.subtitle,
                color = palette.secondary,
                fontSize = 15.sp,
            )
            Surface(
                modifier = Modifier.padding(top = 5.dp),
                shape = RoundedCornerShape(14.dp),
                color = palette.actionBackground,
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 17.dp, vertical = 13.dp),
                    horizontalArrangement = Arrangement.spacedBy(18.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        hero.cta,
                        color = palette.actionForeground,
                        fontSize = 16.sp,
                        fontWeight = FontWeight.Bold,
                    )
                    Text(
                        text = "←",
                        color = palette.actionForeground,
                        fontSize = 22.sp,
                        modifier = Modifier.clearAndSetSemantics {},
                    )
                }
            }
        }
    }
}

@Composable
private fun HomeHeroDecoration(tile: HomeTiles.Tile, hero: HomeTiles.Hero) {
    Box(modifier = Modifier.fillMaxSize()) {
        if (hero.badge == null) {
            FluentGlyph(
                glyph = tile.icon.glyph,
                color = Color.White,
                size = 164.sp,
                modifier = Modifier
                    .align(Alignment.CenterEnd)
                    .offset(x = 20.dp)
                    .rotate(HERO_WATERMARK_ROTATION)
                    .alpha(HERO_WATERMARK_ALPHA)
                    .clearAndSetSemantics {},
            )
        } else {
            Box(
                modifier = Modifier
                    .align(Alignment.CenterEnd)
                    .offset(x = 70.dp)
                    .size(210.dp)
                    .border(1.dp, Color.White, CircleShape)
                    .alpha(HERO_BADGE_RING_ALPHA)
                    .clearAndSetSemantics {},
            )
            Box(
                modifier = Modifier
                    .align(Alignment.CenterEnd)
                    .offset(x = 18.dp)
                    .size(180.dp)
                    .rotate(HERO_BADGE_ROTATION)
                    .alpha(HERO_BADGE_ALPHA)
                    .clearAndSetSemantics {},
            ) {
                FluentGlyph(
                    glyph = tile.icon.glyph,
                    color = Color.White,
                    size = 150.sp,
                    modifier = Modifier.align(Alignment.Center),
                )
                Text(
                    text = "ט\"ו",
                    modifier = Modifier.align(Alignment.Center).padding(top = 35.dp),
                    color = Color.White,
                    fontSize = 42.sp,
                    fontWeight = FontWeight.Bold,
                )
            }
        }
    }
}

private const val COMPACT_COLUMNS = 2
private const val SECONDARY_ALPHA = 0.72f
