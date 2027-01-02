package com.tanah.daily929.dev.parasha

import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.data.PasukSegment
import kotlin.math.ceil

/** The columns computed for one Haftarah custom variant. */
internal class HaftarahScroll(
    /** The catalogued reading this scroll writes; variants stay unmerged. */
    val reading: AuxiliaryReading,
    /** Its computed columns in reading order. */
    val columns: List<ScrollColumn>,
)

/**
 * The Haftarah as the columns of a scroll. Unlike a Sefer Torah, no tradition
 * fixes where its columns and rows begin, so this is a faithful Kotlin port of
 * the website's even-row layout in `haftarah-scroll.ts`: open and closed
 * sections are preserved, rows cost unused space unless a section fills them,
 * and the resulting rows are divided into columns of at most 32 rows.
 */
internal object HaftarahScrollLayout {
    /** Rows a column may take before another one is opened. */
    const val MAX_ROWS = 32

    /** Width of the common column in Al Heperek ems, shared with the Torah scroll. */
    const val COLUMN_WIDTH_EMS = 19.5

    private const val SECTION_SPACE_EMS = 3.0
    private const val WORD_SPACE_EMS = 0.3
    private const val INVERTED_NUN = "׆"
    private const val SCRIBAL_DOT = '\u05C4'

    /** The columns of [ranges], of about the same height. */
    fun columnsFor(
        ranges: List<ScriptureRange>,
        loadPasukim: (Int) -> List<Pasuk>,
        torahScroll: TorahScrollLayout? = null,
    ): List<ScrollColumn> {
        val rows = ranges
            .flatMap { range -> passagesOf(range, loadPasukim, torahScroll) }
            .flatMap(::breakRows)
        if (rows.isEmpty()) return emptyList()
        val count = ceil(rows.size / MAX_ROWS.toDouble()).toInt()
        val perColumn = ceil(rows.size / count.toDouble()).toInt()
        return List(count) { index ->
            ScrollColumn(
                number = index + 1,
                rows = rows.subList(
                    (index * perColumn).coerceAtMost(rows.size),
                    ((index + 1) * perColumn).coerceAtMost(rows.size),
                ).toList(),
            )
        }
    }

    /** Natural width of the written words of [row] in Al Heperek ems, exactly as the website measures it. */
    internal fun writtenWidth(row: ScrollRow): Double {
        val words = row.blocks.flatten().filter { it.written.isNotEmpty() }
        var width = maxOf(words.size - 1, 0) * WORD_SPACE_EMS
        for (word in words) {
            for (letter in word.written) {
                width += LETTER_WIDTHS[letter] ?: 0.0
            }
        }
        return width
    }

    /** Words read without a blank row end; each inner block opens a closed section. */
    private typealias Passage = List<List<ScrollWord>>

    private fun passagesOf(
        range: ScriptureRange,
        loadPasukim: (Int) -> List<Pasuk>,
        torahScroll: TorahScrollLayout?,
    ): List<Passage> {
        val passages = mutableListOf(mutableListOf(mutableListOf<ScrollWord>()))
        for (item in scanText(range, loadPasukim, torahScroll)) {
            if (!item.inUnit) continue
            when (item) {
                is ScanWord -> passages.last().last().add(item.word)
                is ScanSection -> if (item.section == PasukSegment.Type.PTUHA) {
                    passages.add(mutableListOf(mutableListOf()))
                } else {
                    passages.last().add(mutableListOf())
                }
            }
        }
        return passages
            .map { blocks -> blocks.filter { words -> words.isNotEmpty() } }
            .filter { blocks -> blocks.isNotEmpty() }
    }

    /** The words and section breaks inside the canonical span of [range], in canonical order. */
    private fun scanText(
        range: ScriptureRange,
        loadPasukim: (Int) -> List<Pasuk>,
        torahScroll: TorahScrollLayout?,
    ): List<ScanItem> {
        val found = mutableListOf<ScanItem>()
        for (perekId in range.startPerekId..range.endPerekId) {
            for (pasuk in loadPasukim(perekId)) {
                pasuk.segments.forEachIndexed { segmentIndex, segment ->
                    val coordinate = ScrollCoordinate(pasuk.perekId, pasuk.pasukNum, segmentIndex)
                    val inUnit = range.containsCoordinate(pasuk.perekId, pasuk.pasukNum, segmentIndex)
                    when (segment.type) {
                        PasukSegment.Type.PTUHA, PasukSegment.Type.STUMA -> found += ScanSection(segment.type, inUnit)
                        PasukSegment.Type.KTIV, PasukSegment.Type.QRI -> if (isWritten(segment)) {
                            found += ScanWord(
                                ScrollWord(
                                    coordinate = coordinate,
                                    written = torahScroll?.writtenLetters(coordinate, segment)
                                        ?: defaultWrittenLetters(segment),
                                    special = torahScroll?.specialLetter(coordinate),
                                    inUnit = inUnit,
                                    pasuk = pasuk,
                                ),
                            )
                        }
                    }
                }
            }
        }
        return found
    }

    /** Breaks a passage where its rows come out as even as they can. */
    private fun breakRows(passage: Passage): List<ScrollRow> {
        val words = passage.flatten()
        if (words.isEmpty()) return emptyList()
        val openings = passage.mapNotNull { block -> block.firstOrNull() }.map(words::indexOf).toSet()

        // The best rows from every word to the end of the passage.
        val best = mutableListOf(BestRows(cost = 0.0, rows = emptyList()))
        for (from in words.indices.reversed()) {
            var choice: BestRows? = null
            for (to in from + 1..words.size) {
                val row = rowOf(words, openings, from, to)
                val room = roomIn(row)
                if (room < 0 && to > from + 1) break
                val rest = best[words.size - to]
                val cost = rest.cost + unusedCost(row, room)
                val chosen = choice
                if (chosen == null || cost < chosen.cost) {
                    choice = BestRows(cost, listOf(row) + rest.rows)
                }
            }
            choice?.let(best::add)
        }
        return best.getOrNull(words.size)?.rows.orEmpty()
    }

    /** The words from `from` until `to`, grouped again where closed sections open. */
    private fun rowOf(words: List<ScrollWord>, openings: Set<Int>, from: Int, to: Int): ScrollRow {
        val blocks = mutableListOf<List<ScrollWord>>()
        var current = mutableListOf<ScrollWord>()
        for (index in from until to) {
            if (index == from || index in openings) {
                current = mutableListOf()
                blocks.add(current)
            }
            current.add(words[index])
        }
        // A row that ends with its section stays blank to the edge.
        return ScrollRow(blocks, isOpen = to == words.size || to in openings)
    }

    /** Width left in [row] after its required section spaces. */
    private fun roomIn(row: ScrollRow): Double =
        COLUMN_WIDTH_EMS - writtenWidth(row) - (row.blocks.size - 1) * SECTION_SPACE_EMS

    /** Rows filled by a section break cost nothing; others cost their unused width squared. */
    private fun unusedCost(row: ScrollRow, room: Double): Double =
        if (row.isOpen || row.blocks.size > 1) 0.0 else room * room

    private fun defaultWrittenLetters(segment: PasukSegment): String =
        if (INVERTED_NUN in segment.value) {
            INVERTED_NUN
        } else {
            segment.value.filter { it in 'א'..'ת' || it == SCRIBAL_DOT }
        }

    /** A qri paired with a ktiv is read from the ktiv word that already represents it. */
    private fun isWritten(segment: PasukSegment): Boolean = when (segment.type) {
        PasukSegment.Type.KTIV -> true
        PasukSegment.Type.QRI -> segment.pairedOffset == null
        else -> false
    }

    private class BestRows(val cost: Double, val rows: List<ScrollRow>)

    private sealed interface ScanItem {
        val inUnit: Boolean
    }

    private class ScanWord(val word: ScrollWord) : ScanItem {
        override val inUnit: Boolean get() = word.inUnit
    }

    private class ScanSection(val section: PasukSegment.Type, override val inUnit: Boolean) : ScanItem

    /** Letter widths of Al Heperek in ems, matching the website's layout contract. */
    private val LETTER_WIDTHS = mapOf(
        'א' to 0.64,
        'ב' to 0.58,
        'ג' to 0.47,
        'ד' to 0.57,
        'ה' to 0.6,
        'ו' to 0.25,
        'ז' to 0.32,
        'ח' to 0.6,
        'ט' to 0.62,
        'י' to 0.25,
        'כ' to 0.55,
        'ך' to 0.57,
        'ל' to 0.51,
        'מ' to 0.64,
        'ם' to 0.61,
        'נ' to 0.4,
        'ן' to 0.25,
        'ס' to 0.61,
        'ע' to 0.61,
        'פ' to 0.59,
        'ף' to 0.61,
        'צ' to 0.56,
        'ץ' to 0.56,
        'ק' to 0.59,
        'ר' to 0.54,
        'ש' to 0.71,
        'ת' to 0.63,
    )
}
