package com.tanah.daily929.dev.shell.parasha

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.pager.PagerState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.setValue
import com.tanah.daily929.dev.parasha.HaftarahScroll
import kotlin.math.roundToInt

/** Pagers and measured block heights of the surfaces stacked in the shared vertical reading column. */
internal class TiqqunSurfaceRegistry {
    val pagers = mutableMapOf<String, PagerState>()
    val torahBlockHeights = mutableStateMapOf<String, Int>()
    val torahTitleHeights = mutableStateMapOf<String, Int>()
    var divisionHeaderHeightPx by mutableIntStateOf(0)
    var haftarahIntroHeightPx by mutableIntStateOf(0)
}

/**
 * Coordinates vertical row continuity across the Torah scrolls and the shorter
 * Haftarah scroll beneath them. Tops are measured in the unscrolled vertical
 * content: the division header comes first, Torah blocks accumulate in reading
 * order, and Haftarah starts after them and its custom selector.
 */
internal class TiqqunContinuityController(
    private val torahScrolls: List<TiqqunTorahScrollData>,
    private val haftarahScrolls: List<HaftarahScroll>,
    private val torahPagers: Map<String, PagerState>,
    private val scroll: ScrollState,
    private val registry: TiqqunSurfaceRegistry,
    private val metrics: TiqqunMetrics,
) {
    /** Captures the nearest visible row across the currently shown scroll surfaces. */
    fun capturePlace(shownHaftarah: HaftarahScroll?): TiqqunHeldPlace? {
        val surfaces = torahScrolls.mapNotNull { torah ->
            if (torah.columns.isEmpty()) return@mapNotNull null
            val pager = torahPagers[torah.surfaceId] ?: return@mapNotNull null
            val columnIndex = pager.currentPage.coerceIn(0, torah.columns.lastIndex)
            TiqqunSurfaceLayout(
                surfaceId = torah.surfaceId,
                contentTop = contentTop(torah.surfaceId),
                columnIndex = columnIndex,
                rowCount = torah.columns[columnIndex].rows.size,
            )
        }.toMutableList()
        if (shownHaftarah != null && shownHaftarah.columns.isNotEmpty()) {
            val columnIndex = (registry.pagers[shownHaftarah.reading.id]?.currentPage ?: 0)
                .coerceIn(0, shownHaftarah.columns.lastIndex)
            surfaces += TiqqunSurfaceLayout(
                surfaceId = shownHaftarah.reading.id,
                contentTop = contentTop(shownHaftarah.reading.id),
                columnIndex = columnIndex,
                rowCount = shownHaftarah.columns[columnIndex].rows.size,
            )
        }
        return captureTiqqunHeldPlace(surfaces, scroll.value, metrics::geometry)
    }

    /** Reads the exact place of a pressed row before the text view flips. */
    fun holdPlace(surfaceId: String, columnIndex: Int, rowIndex: Int, rowCount: Int): TiqqunHeldPlace {
        val localScroll = (scroll.value - contentTop(surfaceId)).roundToInt()
        val place = metrics.geometry(rowCount).at(columnIndex, rowIndex, localScroll)
        return TiqqunHeldPlace(
            surfaceId = surfaceId,
            columnIndex = place.columnIndex,
            rowIndex = place.rowIndex,
            rowViewportOffset = place.rowViewportOffset,
            rowCount = rowCount,
        )
    }

    /** Restores a held row after the view has been laid out in its new geometry. */
    suspend fun restore(place: TiqqunHeldPlace) {
        val pager = registry.pagers[place.surfaceId] ?: return
        val columnCount = columnCount(place.surfaceId)
        if (columnCount <= 0) return
        pager.scrollToPage(place.columnIndex.coerceIn(0, columnCount - 1))
        scroll.scrollTo(
            restoreTiqqunScrollValue(
                place,
                contentTop(place.surfaceId),
                metrics.geometry(place.rowCount),
            ),
        )
    }

    /** Shared scroll value that puts [rowIndex] of [columnIndex] at the top of the viewport. */
    fun scrollValue(surfaceId: String, columnIndex: Int, rowIndex: Int, rowCount: Int): Int =
        restoreTiqqunScrollValue(
            TiqqunHeldPlace(surfaceId, columnIndex, rowIndex, rowViewportOffset = 0f, rowCount),
            contentTop(surfaceId),
            metrics.geometry(rowCount),
        )

    /**
     * Top of [surfaceId] in the unscrolled vertical reading content. Torah blocks are
     * cumulative in reading order; Haftarah starts after all of them and its intro.
     */
    fun contentTop(surfaceId: String): Float {
        var top = registry.divisionHeaderHeightPx.toFloat()
        for (torah in torahScrolls) {
            if (torah.surfaceId == surfaceId) {
                return top + (registry.torahTitleHeights[torah.surfaceId]?.toFloat() ?: 0f)
            }
            top += registry.torahBlockHeights[torah.surfaceId]?.toFloat() ?: metrics.torahStageHeight
        }
        return top + registry.haftarahIntroHeightPx
    }

    private fun columnCount(surfaceId: String): Int =
        torahScrolls.firstOrNull { it.surfaceId == surfaceId }?.columns?.size
            ?: haftarahScrolls.firstOrNull { it.reading.id == surfaceId }?.columns?.size
            ?: 0
}

internal const val TIQQUN_SURFACE_TORAH = "torah"
