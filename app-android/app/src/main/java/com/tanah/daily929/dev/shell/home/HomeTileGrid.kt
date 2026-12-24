package com.tanah.daily929.dev.shell.home

import android.content.Context
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.view.View
import android.widget.LinearLayout
import android.widget.TextView
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.shell.ShellColors
import com.tanah.daily929.dev.shell.ShellDimensions

private const val TILE_HEADING_SIZE_SP = 15f
private const val TILE_SUBTITLE_SIZE_SP = 12f
private const val TILE_CORNER_DP = 14f
private const val TILE_PADDING_DP = 14f
private const val TILE_GAP_DP = 10f
private const val TILE_MIN_HEIGHT_DP = 84f

/**
 * The two-column destination-tile grid with the contractual masora reflow:
 * when the masora preference is off the masora tile is absent entirely and
 * the Tanahpedia tile spans both columns of its row; enabling the preference
 * reflows the grid live. Taps route the tile's destination — or open the 929
 * index for the picker tile.
 */
internal class HomeTileGrid(
    private val context: Context,
    private val onTile: (ShellRoute.ScaffoldDestination) -> Unit,
    private val onIndexPicker: () -> Unit,
) {
    /** The grid container — rebuilt in place when the masora visibility flips. */
    val view: LinearLayout = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
    }

    /** Rebuilds the grid for the current masora visibility. */
    fun render(masoraVisible: Boolean) {
        view.removeAllViews()
        val tiles = HomeTiles.all.filter { masoraVisible || !it.isMasora }
        var index = 0
        while (index < tiles.size) {
            val tile = tiles[index]
            if (spansFullRow(tile, masoraVisible)) {
                view.addView(tileView(tile), rowLayoutParams())
                index++
            } else if (index + 1 < tiles.size && !spansFullRow(tiles[index + 1], masoraVisible)) {
                view.addView(pairRow(tile, tiles[index + 1]))
                index += 2
            } else {
                view.addView(tileView(tile), rowLayoutParams())
                index++
            }
        }
    }

    /**
     * The reflow rule exactly as specified: Tanahpedia spans the row only when
     * the masora tile is hidden — with masora visible the pair shares the row.
     */
    private fun spansFullRow(tile: HomeTiles.Tile, masoraVisible: Boolean): Boolean =
        tile.destination == ShellRoute.ScaffoldDestination.TANAHPEDIA && !masoraVisible

    private fun pairRow(first: HomeTiles.Tile, second: HomeTiles.Tile): View {
        val row = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
        }
        val gap = ShellDimensions.dp(context, TILE_GAP_DP)
        row.addView(tileView(first), LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
            marginEnd = gap / 2
        })
        row.addView(tileView(second), LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
            marginStart = gap / 2
        })
        row.layoutParams = rowLayoutParams()
        return row
    }

    private fun tileView(tile: HomeTiles.Tile): View {
        val column = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            val pad = ShellDimensions.dp(context, TILE_PADDING_DP)
            setPadding(pad, pad, pad, pad)
            minimumHeight = ShellDimensions.dp(context, TILE_MIN_HEIGHT_DP)
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = ShellDimensions.dpFloat(context, TILE_CORNER_DP)
                setColor(ShellColors.SECONDARY_SURFACE)
            }
        }
        column.addView(
            TextView(context).apply {
                text = tile.heading
                textSize = TILE_HEADING_SIZE_SP
                setTextColor(ShellColors.TERTIARY_INK)
                setTypeface(typeface, Typeface.BOLD)
                textDirection = View.TEXT_DIRECTION_RTL
            },
        )
        if (tile.subtitle.isNotEmpty()) {
            column.addView(
                TextView(context).apply {
                    text = tile.subtitle
                    textSize = TILE_SUBTITLE_SIZE_SP
                    setTextColor(ShellColors.MUTED_INK)
                    textDirection = View.TEXT_DIRECTION_RTL
                },
            )
        }
        column.apply {
            id = tile.automationId
            contentDescription = tile.heading
            isClickable = true
            isFocusable = true
            setOnClickListener {
                val destination = tile.destination
                if (destination == null) {
                    onIndexPicker()
                } else {
                    onTile(destination)
                }
            }
        }
        return column
    }

    private fun rowLayoutParams(): LinearLayout.LayoutParams {
        return LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT,
        ).apply { topMargin = ShellDimensions.dp(context, TILE_GAP_DP) }
    }
}
