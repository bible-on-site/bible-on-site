package com.tanah.daily929.dev.parasha

import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.data.PasukSegment
import com.tanah.daily929.dev.reader.text.DivineNameMasking
import com.tanah.daily929.dev.reader.text.PasukDisplayInputs
import com.tanah.daily929.dev.reader.text.PasukDisplaySpans
import java.io.InputStream
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** Canonical address of one scroll word: perek id, 1-based pasuk and 0-based segment. */
data class ScrollCoordinate(
    /** Global canonical perek id. */
    val perekId: Int,
    /** 1-based pasuk inside the perek. */
    val pasuk: Int,
    /** 0-based segment inside the pasuk. */
    val segmentIndex: Int,
) : Comparable<ScrollCoordinate> {
    override fun compareTo(other: ScrollCoordinate): Int =
        compareValuesBy(this, other, { it.perekId }, { it.pasuk }, { it.segmentIndex })

    override fun toString(): String = "$perekId:$pasuk:$segmentIndex"

    /** Parsing edge of the layout's `perekId:pasuk:segmentIndex` tokens. */
    companion object {
        /** Parses one coordinate token. */
        fun parse(token: String): ScrollCoordinate {
            val (perekId, pasuk, segmentIndex) = token.split(':').map(String::toInt)
            return ScrollCoordinate(perekId, pasuk, segmentIndex)
        }
    }
}

/** How a scribe forms an unusual letter. */
@Serializable
enum class SpecialLetterForm {
    /** Drawn larger than its row. */
    @SerialName("large")
    LARGE,

    /** Drawn smaller than its row. */
    @SerialName("small")
    SMALL,

    /** The severed vav of שלום. */
    @SerialName("broken")
    BROKEN,
}

/** An unusual letter and its 0-based place in the written word. */
@Serializable
class SpecialLetter(
    /** 0-based letter index. */
    val letter: Int,
    /** The form the scribe gives it. */
    val form: SpecialLetterForm,
)

/** One word of the scroll with the canonical segments read from it. */
class ScrollWord(
    /** Canonical address of the written word. */
    val coordinate: ScrollCoordinate,
    /** Scroll letters; empty when they are written with the previous word. */
    val written: String,
    /** The unusual letter of the word, if it has one. */
    val special: SpecialLetter?,
    /** Whether the word belongs to the open parasha. */
    val inUnit: Boolean,
    private val pasuk: Pasuk,
) {
    /** The vocalized reading under the reader's display settings. */
    fun pointedText(inputs: PasukDisplayInputs): String =
        DivineNameMasking.maskText(reading(inputs), inputs.masking)

    /**
     * The scroll letters, honouring הסתר שם השם. Names are matched on the vocalized
     * word, because without vowels אל "to" and אל the name look the same.
     */
    fun writtenText(inputs: PasukDisplayInputs): String {
        val reading = reading(inputs)
        val masked = DivineNameMasking.maskText(reading, inputs.masking)
        return if (masked == reading) written else masked.filter { it in 'א'..'ת' || it == '\'' || it == '-' }
    }

    private fun reading(inputs: PasukDisplayInputs): String {
        if (written == INVERTED_NUN) return INVERTED_NUN
        val segments = pasuk.segments
        val own = coordinate.segmentIndex
        val read = if (segments[own].type == PasukSegment.Type.QRI) listOf(own) else segments.indices.filter { index ->
            val segment = segments[index]
            segment.type == PasukSegment.Type.QRI && segment.pairedOffset?.plus(index) == own
        }
        return read.joinToString(" ") { index ->
            PasukDisplaySpans.displayValueOf(pasuk, segments[index], index, inputs.taamim, inputs.taamimMode)
        }
    }
}

/** One scroll row; a row without blocks is left blank by the scribe. */
class ScrollRow(
    /** Word groups parted by a closed-section or song space. */
    val blocks: List<List<ScrollWord>>,
    /** Whether an open section leaves the rest of the row blank. */
    val isOpen: Boolean,
) {
    /** Coordinates of the pesukim that begin in the row. */
    val pasukStarts: List<ScrollCoordinate>
        get() = blocks.flatten().map { it.coordinate }.filter { it.segmentIndex == 0 }
}

/** One column of a scroll. Torah columns always carry the shared 42 rows; computed scrolls may be shorter. */
class ScrollColumn(
    /** 1-based column number inside its scroll; 1-245 in a Sefer Torah. */
    val number: Int,
    /** The rows in order. */
    val rows: List<ScrollRow>,
)

/**
 * The Sefer Torah layout shared with the website: the exact canonical word every
 * row begins and ends on. The format is documented in docs/data/torah-scroll-layout.md.
 */
@Serializable
class TorahScrollLayout(
    /** Rows in every column. */
    val rowsPerColumn: Int,
    private val columns: List<List<String>>,
    private val spelling: Map<String, String>,
    private val specialLetters: Map<String, SpecialLetter>,
) {
    /** Number of columns in the whole Torah. */
    val columnCount: Int get() = columns.size

    /** The whole columns that [range] is written on, in reading order. */
    fun columnsFor(range: ScriptureRange, loadPasukim: (Int) -> List<Pasuk>): List<ScrollColumn> =
        columnsFor(listOf(range), loadPasukim)

    /**
     * The whole columns that [ranges] are written on, in reading order. Disjoint
     * ranges of one scroll share their physical columns; words outside every
     * range are dimmed and intentional overlaps remain written exactly once.
     */
    fun columnsFor(ranges: List<ScriptureRange>, loadPasukim: (Int) -> List<Pasuk>): List<ScrollColumn> =
        columns.withIndex().filter { (_, rows) -> ranges.any { range -> overlaps(rows, range) } }.map { (index, rows) ->
            ScrollColumn(
                number = index + 1,
                rows = rows.map { row ->
                    ScrollRow(blocksOf(row).map { blockWords(it, ranges, loadPasukim) }, row.endsWith(OPEN_SECTION))
                },
            )
        }

    private fun overlaps(rows: List<String>, range: ScriptureRange): Boolean {
        val blocks = rows.flatMap(::blocksOf)
        val start = blocks.first().first
        val end = blocks.last().second
        val rangeStart = ScrollCoordinate(range.startPerekId, range.startPasuk, 0)
        val rangeEnd = ScrollCoordinate(range.endPerekId, range.endPasuk, Int.MAX_VALUE)
        return rangeStart <= end && rangeEnd >= start
    }

    private fun blockWords(
        block: Pair<ScrollCoordinate, ScrollCoordinate>,
        ranges: List<ScriptureRange>,
        loadPasukim: (Int) -> List<Pasuk>,
    ): List<ScrollWord> {
        val (start, end) = block
        val words = mutableListOf<ScrollWord>()
        for (perekId in start.perekId..end.perekId) {
            val firstPasuk = if (perekId == start.perekId) start.pasuk else 1
            val lastPasuk = if (perekId == end.perekId) end.pasuk else Int.MAX_VALUE
            for (pasuk in loadPasukim(perekId)) {
                if (pasuk.pasukNum < firstPasuk || pasuk.pasukNum > lastPasuk) continue
                pasuk.segments.forEachIndexed { index, segment ->
                    val coordinate = ScrollCoordinate(pasuk.perekId, pasuk.pasukNum, index)
                    if (coordinate in start..end && isWritten(segment)) {
                        words.add(
                            ScrollWord(
                                coordinate = coordinate,
                                written = writtenLetters(coordinate, segment),
                                special = specialLetter(coordinate),
                                inUnit = ranges.any { it.containsPasuk(pasuk.perekId, pasuk.pasukNum) },
                                pasuk = pasuk,
                            ),
                        )
                    }
                }
            }
        }
        return words
    }

    /** The letters this layout writes at [coordinate], including its canonical spelling overrides. */
    internal fun writtenLetters(coordinate: ScrollCoordinate, segment: PasukSegment): String =
        if (INVERTED_NUN in segment.value) {
            INVERTED_NUN
        } else {
            spelling[coordinate.toString()] ?: segment.value.filter { it in 'א'..'ת' || it == SCRIBAL_DOT }
        }

    /** The unusual letter form this layout records at [coordinate], if any. */
    internal fun specialLetter(coordinate: ScrollCoordinate): SpecialLetter? = specialLetters[coordinate.toString()]

    /** Loading edge of the bundled layout. */
    companion object {
        /** The bundled asset name inside the APK assets root. */
        const val ASSET_NAME = "torah-scroll-layout.json"

        private const val OPEN_SECTION = '.'
        private const val SCRIBAL_DOT = '\u05C4'
        private val json = Json { ignoreUnknownKeys = true }

        /** Reads the layout from the bundled asset bytes. */
        fun load(stream: InputStream): TorahScrollLayout =
            json.decodeFromString(stream.readBytes().decodeToString())

        private fun blocksOf(row: String): List<Pair<ScrollCoordinate, ScrollCoordinate>> =
            row.trimEnd(OPEN_SECTION).split('|', '/').filter(String::isNotEmpty).map { block ->
                val (start, end) = block.split('-').map(ScrollCoordinate::parse)
                start to end
            }

        /** A qri paired with a ktiv is read from the ktiv word that already represents it. */
        private fun isWritten(segment: PasukSegment): Boolean = when (segment.type) {
            PasukSegment.Type.KTIV -> true
            PasukSegment.Type.QRI -> segment.pairedOffset == null
            else -> false
        }
    }
}

private const val INVERTED_NUN = "׆"
