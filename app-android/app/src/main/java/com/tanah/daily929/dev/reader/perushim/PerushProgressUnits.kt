package com.tanah.daily929.dev.reader.perushim

/** One rendered inline-commentary block on the reading axis. */
data class PerushProgressBlock(
    /** Pasuk number containing the block. */
    val pasukNum: Int,
    /** Perush identity inside that pasuk row. */
    val perushId: Int,
    /** Aggregate word count of every note in the block. */
    val wordCount: Int,
    /** Cumulative words through the block in visual reading order. */
    val cumulativeWords: Int,
)

/** Validated flattened commentary axis, or the hidden empty projection. */
data class PerushProgressProjection(
    /** Ordered nonzero blocks in pasuk/catalog display order. */
    val blocks: List<PerushProgressBlock>,
    /** Total words on the validated axis. */
    val totalWords: Int,
) {
    /** Whether a trustworthy commentary axis exists. */
    val visible: Boolean
        get() = totalWords > 0 && blocks.isNotEmpty()

    /** Hidden projection used for missing or invalid inputs. */
    companion object {
        /** The canonical hidden projection. */
        val HIDDEN = PerushProgressProjection(emptyList(), 0)
    }
}

/**
 * Pure projection of stored per-note commentary counts onto the inline reader.
 * Validation is deliberately all-or-nothing: unknown, corrupt, or incomplete
 * selected perushim collapse the whole axis instead of painting partial progress
 * as complete.
 */
object PerushProgressUnits {
    /** Builds the flattened axis in visual reading order from chapter pasuk numbers. */
    fun forInlineScroller(
        pasukNums: List<Int>,
        selectedPerushim: List<Perush>,
        noteUnitsByPerush: Map<Int, List<ReadingProgressUnit>>,
    ): PerushProgressProjection {
        if (pasukNums.isEmpty() || selectedPerushim.isEmpty()) {
            return PerushProgressProjection.HIDDEN
        }
        val chapterPasukim = pasukNums.toSet()
        val wordsByBlock = mutableMapOf<Pair<Int, Int>, Int>()
        val valid = selectedPerushim.all { perush ->
            validateAndGroupPerushUnits(perush, noteUnitsByPerush[perush.id].orEmpty(), chapterPasukim, wordsByBlock)
        }
        return if (valid) {
            flatten(pasukNums, selectedPerushim.map { it.id }, wordsByBlock)
        } else {
            PerushProgressProjection.HIDDEN
        }
    }

    /** Maps anchor pasuk plus measured same-row block shares onto the word axis. */
    fun fraction(
        projection: PerushProgressProjection,
        anchorPasukNum: Int,
        anchorBlockFractions: Map<Int, Double>?,
        contentEndVisible: Boolean,
    ): Double = when {
        projection.totalWords <= 0 -> 0.0
        contentEndVisible -> 1.0
        else -> interpolatedFraction(projection, anchorPasukNum, anchorBlockFractions)
    }

    private fun interpolatedFraction(
        projection: PerushProgressProjection,
        anchorPasukNum: Int,
        anchorBlockFractions: Map<Int, Double>?,
    ): Double {
        val passedWords = projection.blocks
            .filter { it.pasukNum <= anchorPasukNum }
            .sumOf { block ->
                if (block.pasukNum < anchorPasukNum) {
                    block.wordCount.toDouble()
                } else {
                    val share = anchorBlockFractions?.get(block.perushId) ?: 0.0
                    block.wordCount * share.coerceIn(0.0, 1.0)
                }
            }
        return (passedWords / projection.totalWords).coerceIn(0.0, 1.0)
    }

    private fun flatten(
        pasukNums: List<Int>,
        selectedPerushIds: List<Int>,
        wordsByBlock: Map<Pair<Int, Int>, Int>,
    ): PerushProgressProjection {
        var cumulativeWords = 0
        val blocks = mutableListOf<PerushProgressBlock>()
        for (pasukNum in pasukNums) {
            for (perushId in selectedPerushIds) {
                val wordCount = wordsByBlock[pasukNum to perushId] ?: 0
                if (wordCount != 0) {
                    cumulativeWords += wordCount
                    blocks += PerushProgressBlock(pasukNum, perushId, wordCount, cumulativeWords)
                }
            }
        }
        return PerushProgressProjection(blocks, cumulativeWords)
    }

    private fun validateAndGroupPerushUnits(
        perush: Perush,
        noteUnits: List<ReadingProgressUnit>,
        chapterPasukim: Set<Int>,
        wordsByBlock: MutableMap<Pair<Int, Int>, Int>,
    ): Boolean {
        val expectedWords = perush.readingMetric?.wordCount
        if (expectedWords == null || expectedWords < 0) {
            return false
        }
        var perushWords = 0
        var lastPasukNum = 0
        var lastNoteIndex = -1
        var valid = true
        var index = 0
        while (valid && index < noteUnits.size) {
            val unit = noteUnits[index]
            val coordinate = parseNoteKey(unit.key)
            valid = coordinate != null &&
                unitIsOrderedAndInChapter(unit, coordinate, chapterPasukim, lastPasukNum, lastNoteIndex)
            if (valid && coordinate != null) {
                perushWords += unit.wordCount
                valid = unit.cumulativeWords == perushWords
                wordsByBlock[coordinate.first to perush.id] =
                    (wordsByBlock[coordinate.first to perush.id] ?: 0) + unit.wordCount
                lastPasukNum = coordinate.first
                lastNoteIndex = coordinate.second
            }
            index++
        }
        return valid && perushWords == expectedWords
    }

    private fun unitIsOrderedAndInChapter(
        unit: ReadingProgressUnit,
        coordinate: Pair<Int, Int>,
        chapterPasukim: Set<Int>,
        lastPasukNum: Int,
        lastNoteIndex: Int,
    ): Boolean {
        val (pasukNum, noteIndex) = coordinate
        val orderRegresses = pasukNum < lastPasukNum || (pasukNum == lastPasukNum && noteIndex <= lastNoteIndex)
        return unit.wordCount >= 0 && pasukNum in chapterPasukim && !orderRegresses
    }

    private fun parseNoteKey(key: String): Pair<Int, Int>? {
        val separator = key.indexOf(':')
        if (separator <= 0 || separator >= key.length - 1) {
            return null
        }
        val pasuk = key.substring(0, separator).toIntOrNull()?.takeIf { it > 0 }
        val noteIndex = key.substring(separator + 1).toIntOrNull()?.takeIf { it >= 0 }
        return if (pasuk != null && noteIndex != null) {
            pasuk to noteIndex
        } else {
            null
        }
    }
}
