package com.tanah.daily929.dev.shell.parasha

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

private const val MIN_SECTION_GAP = 0.08f
