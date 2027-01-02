package com.tanah.daily929.dev.shell.parasha

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.pager.PagerState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.setValue
import com.tanah.daily929.dev.parasha.HaftarahScroll
import com.tanah.daily929.dev.parasha.ScrollColumn
import kotlin.math.roundToInt

/** The horizontal pager of each scroll surface, plus the fixed height of the Haftarah heading above it. */
internal class TiqqunSurfaceRegistry {
    val pagers = mutableMapOf<String, PagerState>()
    var haftarahIntroHeightPx by mutableIntStateOf(0)
}

/**
 * Coordinates vertical row continuity across the Torah scroll and the shorter
 * Haftarah scroll beneath it. Tops are measured in the unscrolled vertical
 * content: Torah starts at zero, while Haftarah starts after the current Torah
 * stage height and its fixed custom selector.
 */
internal class TiqqunContinuityController(
    private val torahColumns: List<ScrollColumn>,
    private val haftarahScrolls: List<HaftarahScroll>,
    private val torahPager: PagerState,
    private val scroll: ScrollState,
    private val registry: TiqqunSurfaceRegistry,
    private val metrics: TiqqunMetrics,
) {
    /** Captures the nearest visible row across the currently shown scroll surfaces. */
    fun capturePlace(shownHaftarah: HaftarahScroll?): TiqqunHeldPlace? {
        val surfaces = mutableListOf(
            TiqqunSurfaceLayout(
                surfaceId = TIQQUN_SURFACE_TORAH,
                contentTop = contentTop(TIQQUN_SURFACE_TORAH),
                columnIndex = torahPager.currentPage,
                rowCount = torahColumns.firstOrNull()?.rows?.size ?: TIQQUN_ROWS_PER_COLUMN,
            ),
        )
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

    /** Top of [surfaceId] in the unscrolled vertical reading content. */
    fun contentTop(surfaceId: String): Float =
        if (surfaceId == TIQQUN_SURFACE_TORAH) {
            0f
        } else {
            metrics.torahStageHeight + registry.haftarahIntroHeightPx
        }

    private fun columnCount(surfaceId: String): Int =
        if (surfaceId == TIQQUN_SURFACE_TORAH) {
            torahColumns.size
        } else {
            haftarahScrolls.firstOrNull { it.reading.id == surfaceId }?.columns?.size ?: 0
        }
}

internal const val TIQQUN_SURFACE_TORAH = "torah"
