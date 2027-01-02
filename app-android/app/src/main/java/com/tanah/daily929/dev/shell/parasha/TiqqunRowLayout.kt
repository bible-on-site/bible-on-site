package com.tanah.daily929.dev.shell.parasha

import com.tanah.daily929.dev.parasha.ScrollColumn
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.roundToInt

/** Measured width of one word and the space that parts it from the next word of its block. */
internal data class TiqqunWordSize(val width: Float, val gapAfter: Float)

/** Where the words of one row stand, measured from the right edge of the column. */
internal class TiqqunRowPlacement(
    /** Horizontal scale of the letters. */
    val stretch: Float,
    /** Width added to each ordinary word space after the letters have stretched. */
    val extraWordSpace: Float,
    /** Distance of each word's right edge from the column's right edge, per block. */
    val offsets: List<List<Float>>,
)

/** What the painter needs to know before joining adjacent words into one text run. */
internal class TiqqunWordBatching(val inUnit: Boolean, val mergeable: Boolean)

/** A consecutive half-open word range drawn as one text run. */
internal class TiqqunWordGroup(val start: Int, val end: Int)

/**
 * Places the words of one row as a scribe does: a full row reaches both column
 * edges, by drawing the letters out up to [maxStretch] and then by widening the word
 * spaces; an open section keeps its natural width; and the groups of a closed section
 * or a song share the space that is left between them.
 */
internal fun placeTiqqunRow(
    blocks: List<List<TiqqunWordSize>>,
    columnWidth: Float,
    isOpen: Boolean,
    maxStretch: Float,
): TiqqunRowPlacement {
    val natural = blocks.sumOf { block -> naturalWidth(block).toDouble() }.toFloat()
    if (natural <= 0f) return TiqqunRowPlacement(1f, 0f, blocks.map { block -> block.map { 0f } })
    val minimumGap = columnWidth * MIN_SECTION_GAP
    val room = columnWidth - minimumGap * (blocks.size - 1)
    val justified = blocks.size == 1 && !isOpen
    val stretch = (room / natural).coerceAtMost(if (justified) maxStretch else 1f)
    val remaining = columnWidth - natural * stretch
    val wordSpaces = blocks.first().dropLast(1).count { it.gapAfter > 0f }
    val extraWordSpace = if (justified && wordSpaces > 0) remaining / wordSpaces else 0f
    val sectionSpace = if (blocks.size > 1) remaining / (blocks.size - 1) else 0f

    var cursor = 0f
    val offsets = blocks.map { block ->
        val placed = block.map { word ->
            val offset = cursor
            cursor += (word.width + word.gapAfter) * stretch + if (word.gapAfter > 0f) extraWordSpace else 0f
            offset
        }
        cursor += sectionSpace - block.last().gapAfter * stretch
        placed
    }
    return TiqqunRowPlacement(stretch, extraWordSpace, offsets)
}

/**
 * Groups adjacent ordinary words so one shaped text run can draw them. Spaces widened
 * by justification are positional rather than font spaces, so those rows keep single-word runs.
 */
internal fun groupTiqqunWords(words: List<TiqqunWordBatching>, widenedSpaces: Boolean): List<TiqqunWordGroup> {
    if (words.isEmpty()) return emptyList()
    val groups = mutableListOf<TiqqunWordGroup>()
    var start = 0
    for (index in 1..words.size) {
        val joinsPrevious = index < words.size && !widenedSpaces &&
            words[index].mergeable && words[index - 1].mergeable &&
            words[index].inUnit == words[index - 1].inUnit
        if (!joinsPrevious) {
            groups += TiqqunWordGroup(start, index)
            start = index
        }
    }
    return groups
}

/** Width of a block without the space after its last word. */
internal fun naturalWidth(block: List<TiqqunWordSize>): Float =
    block.sumOf { (it.width + it.gapAfter).toDouble() }.toFloat() - (block.lastOrNull()?.gapAfter ?: 0f)

/** Width a row needs before layout may widen its section spaces. */
internal fun naturalTiqqunRowWidth(blocks: List<List<TiqqunWordSize>>, columnWidth: Float): Float =
    blocks.sumOf { block -> naturalWidth(block).toDouble() }.toFloat() +
        columnWidth * MIN_SECTION_GAP * (blocks.size - 1).coerceAtLeast(0)

/** A row's place on one parchment page: its column page, row index, and row top relative to the viewport. */
internal data class TiqqunRowPlace(
    /** 0-based page inside the columns of the open unit. */
    val columnIndex: Int,
    /** 0-based row inside the physical column. */
    val rowIndex: Int,
    /** Pixels from the vertical viewport's top to this row's top; negative when the row begins above it. */
    val rowViewportOffset: Float,
)

/** The 0-based row on which the open unit's first written word stands. */
internal fun tiqqunUnitStartRow(column: ScrollColumn?): Int =
    column?.rows?.indexOfFirst { row -> row.blocks.any { block -> block.any { word -> word.inUnit } } }
        ?.takeIf { it >= 0 } ?: 0

/** The fixed vertical row geometry of one tiqqun view, used to carry a row place across views. */
internal class TiqqunRowGeometry(
    private val handleHeight: Float,
    private val topMargin: Float,
    private val rowHeight: Float,
    private val rowCount: Int = TIQQUN_ROWS_PER_COLUMN,
) {
    init {
        require(rowCount > 0) { "A tiqqun column must have rows" }
    }

    /** Reads the first whole row at or below the viewport top. */
    fun capture(columnIndex: Int, scrollValue: Int): TiqqunRowPlace {
        require(rowHeight > 0f) { "A tiqqun row must have height" }
        val viewportContentOffset = scrollValue - handleHeight - topMargin
        val rowPosition = viewportContentOffset / rowHeight
        val nearestRow = rowPosition.roundToInt()
        // Integer scroll positions can sit a fraction of a pixel from an exact row
        // boundary; treat that as the boundary row rather than skipping one row.
        val rowIndex = if (abs(rowPosition - nearestRow) * rowHeight <= ROW_BOUNDARY_TOLERANCE_PX) {
            nearestRow
        } else {
            ceil(rowPosition).toInt()
        }.coerceIn(0, rowCount - 1)
        return TiqqunRowPlace(columnIndex, rowIndex, rowIndex * rowHeight - viewportContentOffset)
    }

    /** Reads the exact viewport place of [rowIndex], for a press inside that row. */
    fun at(columnIndex: Int, rowIndex: Int, scrollValue: Int): TiqqunRowPlace {
        val viewportContentOffset = scrollValue - handleHeight - topMargin
        return TiqqunRowPlace(columnIndex, rowIndex, rowIndex * rowHeight - viewportContentOffset)
    }

    /** Vertical scroll value that puts [place] back at its viewport offset in this geometry. */
    fun scrollValue(place: TiqqunRowPlace): Int =
        (handleHeight + topMargin + place.rowIndex * rowHeight - place.rowViewportOffset).roundToInt()
}

/** A row held through a view change on one of the scrolls shown below each other. */
internal data class TiqqunHeldPlace(
    /** Stable identity of the Torah scroll or one Haftarah variant. */
    val surfaceId: String,
    /** 0-based horizontal page inside that scroll. */
    val columnIndex: Int,
    /** 0-based row inside that scroll's physical column. */
    val rowIndex: Int,
    /** Pixels from the vertical viewport's top to this row's top. */
    val rowViewportOffset: Float,
    /** Rows in the held column, so shorter Haftarah columns keep their own geometry. */
    val rowCount: Int,
) {
    /** Geometry form used by [TiqqunRowGeometry]. */
    fun rowPlace(): TiqqunRowPlace = TiqqunRowPlace(columnIndex, rowIndex, rowViewportOffset)
}

/** One scroll's measured position inside the shared vertical reading column. */
internal class TiqqunSurfaceLayout(
    val surfaceId: String,
    /** Top of the scroll stage, including its upper handle, in unscrolled vertical-content pixels. */
    val contentTop: Float,
    /** Current 0-based horizontal page of the scroll. */
    val columnIndex: Int,
    /** Rows in the current column of this scroll. */
    val rowCount: Int,
)

/**
 * Captures the nearest whole row at or below the shared viewport top across the
 * Torah scrolls and the Haftarah scroll beneath them. Surfaces already above the
 * viewport have a negative clamped row offset and are skipped.
 */
internal fun captureTiqqunHeldPlace(
    surfaces: List<TiqqunSurfaceLayout>,
    scrollValue: Int,
    geometry: (Int) -> TiqqunRowGeometry,
): TiqqunHeldPlace? = surfaces.mapNotNull { surface ->
    val localScroll = (scrollValue - surface.contentTop).roundToInt()
    val place = geometry(surface.rowCount).capture(surface.columnIndex, localScroll)
    if (place.rowViewportOffset < -ROW_BOUNDARY_TOLERANCE_PX) {
        null
    } else {
        TiqqunHeldPlace(
            surfaceId = surface.surfaceId,
            columnIndex = place.columnIndex,
            rowIndex = place.rowIndex,
            rowViewportOffset = place.rowViewportOffset,
            rowCount = surface.rowCount,
        )
    }
}.minByOrNull { it.rowViewportOffset }

/** Shared vertical scroll value that restores [place] within the surface whose top is [contentTop]. */
internal fun restoreTiqqunScrollValue(
    place: TiqqunHeldPlace,
    contentTop: Float,
    geometry: TiqqunRowGeometry,
): Int = (contentTop + geometry.scrollValue(place.rowPlace())).roundToInt().coerceAtLeast(0)

/** Column and row where a pasuk begins inside one computed scroll. */
internal data class TiqqunRowTarget(val columnIndex: Int, val rowIndex: Int)

/** Finds the row whose written line begins the pasuk at ([perekId], [pasuk]), or null when absent. */
internal fun tiqqunRowTargetOf(columns: List<ScrollColumn>, perekId: Int, pasuk: Int): TiqqunRowTarget? {
    columns.forEachIndexed { columnIndex, column ->
        column.rows.forEachIndexed { rowIndex, row ->
            if (row.pasukStarts.any { it.perekId == perekId && it.pasuk == pasuk && it.segmentIndex == 0 }) {
                return TiqqunRowTarget(columnIndex, rowIndex)
            }
        }
    }
    return null
}

internal const val TIQQUN_ROWS_PER_COLUMN = 42

private const val MIN_SECTION_GAP = 0.08f
private const val ROW_BOUNDARY_TOLERANCE_PX = 0.5f
