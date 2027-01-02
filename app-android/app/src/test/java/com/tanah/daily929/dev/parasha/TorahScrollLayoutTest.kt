package com.tanah.daily929.dev.parasha

import com.tanah.daily929.dev.content.JdbcSqliteDatabase
import com.tanah.daily929.dev.content.SqliteDatabase
import com.tanah.daily929.dev.content.repositoryFile
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.data.PesukimLoader
import com.tanah.daily929.dev.reader.text.DivineNameMaskOption
import com.tanah.daily929.dev.reader.text.DivineNameMaskingOptions
import com.tanah.daily929.dev.reader.text.NameReplacement
import com.tanah.daily929.dev.reader.text.PasukDisplayInputs
import com.tanah.daily929.dev.reader.text.TaamimMode
import com.tanah.daily929.dev.shell.parasha.TiqqunMarginNotes
import com.tanah.daily929.dev.shell.parasha.tiqqunUnitStartRow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Resolves the shared scroll layout against the packaged corpus. */
class TorahScrollLayoutTest {
    private val layout =
        repositoryFile("web/bible-on-site/src/data/parasha/torah-scroll-layout.json").inputStream()
            .use(TorahScrollLayout::load)

    /** Every Torah word is written once, in order, and the letters match the count of a kosher scroll. */
    @Test
    fun coversTheWholeTorahWithTheLettersOfAScroll() = withPesukim { loadPasukim ->
        val columns = layout.columnsFor(range(1, 1, LAST_TORAH_PEREK, 12), loadPasukim)
        val words = columns.flatMap { it.rows }.flatMap { it.blocks }.flatten()
        val lettersBySefer = seferStarts.zipWithNext().map { (start, next) ->
            words.filter { it.coordinate.perekId in start until next }
                .sumOf { word -> word.written.count { it in 'א'..'ת' } }
        }

        assertEquals(245, columns.size)
        assertEquals(layout.columnCount, columns.size)
        assertTrue(columns.all { it.rows.size == layout.rowsPerColumn })
        assertEquals(words.map { it.coordinate }.distinct().sorted(), words.map { it.coordinate })
        assertEquals(listOf(78_064, 63_529, 44_790, 63_530, 54_892), lettersBySefer)
        assertTrue(words.all { it.inUnit && it.pointedText(plain).isNotEmpty() })
    }

    /** A unit takes the whole columns it is written on and marks the words of its neighbours. */
    @Test
    fun marksWordsOutsideTheUnit() = withPesukim { loadPasukim ->
        val columns = layout.columnsFor(range(6, 9, 11, 32), loadPasukim)
        val words = columns.flatMap { it.rows }.flatMap { it.blocks }.flatten()

        assertEquals(ScrollCoordinate(6, 9, 0), words.first { it.inUnit }.coordinate)
        assertEquals(6, columns.first().number)
        assertEquals(31, tiqqunUnitStartRow(columns.first()))
        assertTrue(words.any { !it.inUnit })
        assertTrue(columns.zipWithNext().all { (left, right) -> right.number == left.number + 1 })
    }

    /** Disjoint and overlapping ranges are unioned on shared columns without writing a word twice. */
    @Test
    fun unionsMultipleRangesOnSharedColumns() = withPesukim { loadPasukim ->
        val columns = layout.columnsFor(
            listOf(range(1, 1, 1, 2), range(1, 2, 1, 3), range(1, 5, 1, 6)),
            loadPasukim,
        )
        val words = columns.flatMap { it.rows }.flatMap { it.blocks }.flatten()

        assertEquals(words.map { it.coordinate }.distinct(), words.map { it.coordinate })
        assertTrue(words.filter { it.coordinate.pasuk in 1..3 }.all { it.inUnit })
        assertTrue(words.filter { it.coordinate.pasuk == 4 }.all { !it.inUnit })
        assertTrue(words.filter { it.coordinate.pasuk in 5..6 }.all { it.inUnit })
    }

    /** A special day's simultaneous aliyot collapse to one range label in the margin. */
    @Test
    fun collapsesSimultaneousSpecialDayAliyahLabels() = withDatabase { database, loadPasukim ->
        val reading = checkNotNull(ParashaCatalogLoader.load(database).specialDay("חול-המועד-סוכות-יום-א"))
        val edot = reading.divisions.first { it.id == "edot-hamizrah" }
        val notes = TiqqunMarginNotes.forDivision(edot) { 29 }
        val columns = layout.columnsFor(reading.scrolls[0], loadPasukim)
        val row = checkNotNull(
            columns.flatMap { it.rows }.firstOrNull { row ->
                row.pasukStarts.any { it.perekId == 146 && it.pasuk == 17 }
            },
        )

        assertEquals("ראשון-רביעי", notes.linesFor(row).first())
    }

    /** Two simultaneous aliyot stay separate rather than collapsing into a range. */
    @Test
    fun keepsTwoSimultaneousSpecialDayAliyahLabelsSeparate() = withDatabase { database, loadPasukim ->
        val reading = checkNotNull(ParashaCatalogLoader.load(database).specialDay("חול-המועד-סוכות-יום-א"))
        val ashkenaz = reading.divisions.first { it.id == "ashkenaz" }
        val notes = TiqqunMarginNotes.forDivision(ashkenaz) { 29 }
        val columns = layout.columnsFor(reading.scrolls[0], loadPasukim)
        val row = checkNotNull(
            columns.flatMap { it.rows }.firstOrNull { row ->
                row.pasukStarts.any { it.perekId == 146 && it.pasuk == 17 }
            },
        )

        assertEquals(listOf("ראשון", "רביעי"), notes.linesFor(row).take(2))
    }

    /** Masking replaces a name on both sides and leaves ordinary words as written. */
    @Test
    fun masksNamesOnBothSides() = withPesukim { loadPasukim ->
        val row = layout.columnsFor(range(1, 1, 1, 1), loadPasukim).first().rows.first()
        val (bereshit, _, elohim) = row.blocks.first()

        assertEquals("בראשית", bereshit.writtenText(masked))
        assertEquals(SpecialLetterForm.LARGE, bereshit.special?.form)
        assertEquals("אלהים", elohim.writtenText(plain))
        assertEquals("א-להים", elohim.writtenText(masked))
        assertEquals("אֱ-לֹהִ֑ים", elohim.pointedText(masked).trim())
        assertEquals(ScrollCoordinate(1, 1, 0), row.pasukStarts.first())
    }

    /** ה'/ד' carry only the taam on the pointed side; the scroll side stays unpointed. */
    @Test
    fun masksYhwhWithOnlyItsTaamOnThePointedSide() = withPesukim { loadPasukim ->
        val words = layout.columnsFor(range(2, 4, 2, 4), loadPasukim)
            .flatMap { it.rows }
            .flatMap { it.blocks }
            .flatten()
        val yhwh = words.first { it.coordinate == ScrollCoordinate(2, 4, 7) }

        assertEquals("ה֥'", yhwh.pointedText(masked))
        assertEquals("ד֥'", yhwh.pointedText(maskedAsDalet))
        assertEquals("ה'", yhwh.writtenText(masked))
    }

    /** Every Shabbat aliyah of every parasha is printed beside the row it begins in. */
    @Test
    fun printsEveryAliyahInTheMargin() = withDatabase { database, loadPasukim ->
        val units = ParashaCatalogLoader.load(database).units
        assertEquals(54, units.size)
        for (unit in units) {
            val notes = TiqqunMarginNotes(unit.aliyahLayers, MinhagPreferences.ALL_CUSTOMS) { 1 }
            val lines = layout.columnsFor(unit.torahRange, loadPasukim).flatMap { it.rows }.flatMap(notes::linesFor)
            val expected = unit.aliyahLayers.first {
                it.schemeId == "shabbat" && it.readingKind == "standalone" && it.customId == null
            }.boundaries.map { it.label }
            assertEquals(unit.heading, expected.sorted(), lines.filter { it in expected }.sorted())
        }
        val first = layout.columnsFor(units.first().torahRange, loadPasukim).first().rows.first()
        val notes = TiqqunMarginNotes(units.first().aliyahLayers, MinhagPreferences.ALL_CUSTOMS) { 1 }
        assertEquals(listOf("ראשון", "א א"), notes.linesFor(first))
    }

    /** The app ships the notice that the layout's MIT license requires. */
    @Test
    fun shipsTheLayoutLicense() {
        val name = "torah-scroll-layout-license.txt"
        val source = "app-ios/Packages/TanahFoundation/Sources/TanahFeatureState/Resources/$name"

        assertTrue("Akiva Gordon" in repositoryFile(source).readText())
        assertTrue(source in repositoryFile("app-android/app/build.gradle.kts").readText())
    }

    private val plain = inputs(masking = false)
    private val masked = inputs(masking = true)
    private val maskedAsDalet = inputs(masking = true, yhwh = NameReplacement(DivineNameMaskOption.DALET))

    private companion object {
        const val LAST_TORAH_PEREK = 187
        val seferStarts = listOf(1, 51, 91, 118, 154, 188)
    }
}

private fun withPesukim(block: ((Int) -> List<Pasuk>) -> Unit) =
    withDatabase { _, loadPasukim -> block(loadPasukim) }

private fun withDatabase(block: (SqliteDatabase, (Int) -> List<Pasuk>) -> Unit) {
    val file = repositoryFile("app/BibleOnSite/Resources/Raw/sefaria-dump-5784-sivan-4.tanah_view.sqlite")
    JdbcSqliteDatabase.Factory.openReadOnly(file).use { database ->
        val cache = mutableMapOf<Int, List<Pasuk>>()
        block(database) { perekId -> cache.getOrPut(perekId) { PesukimLoader.load(database, perekId) } }
    }
}

private fun range(startPerek: Int, startPasuk: Int, endPerek: Int, endPasuk: Int) = ScriptureRange(
    startPerekId = startPerek,
    startPasuk = startPasuk,
    endPerekId = endPerek,
    endPasuk = endPasuk,
)

private fun inputs(
    masking: Boolean,
    yhwh: NameReplacement = NameReplacement(DivineNameMaskOption.HEH),
): PasukDisplayInputs {
    val hyphen = NameReplacement(DivineNameMaskOption.HYPHEN)
    val options = DivineNameMaskingOptions(
        enabled = masking,
        elohim = hyphen,
        yhwh = yhwh,
        el = hyphen,
        shaddai = NameReplacement(DivineNameMaskOption.AS_IS),
    )
    return PasukDisplayInputs(options, taamim = null, taamimMode = TaamimMode.MESHULAV)
}
