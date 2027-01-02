package com.tanah.daily929.dev.parasha

import com.tanah.daily929.dev.content.JdbcSqliteDatabase
import com.tanah.daily929.dev.content.SqliteDatabase
import com.tanah.daily929.dev.content.repositoryFile
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.data.PesukimLoader
import com.tanah.daily929.dev.shell.parasha.tiqqunUnitStartRow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Ports the website's Haftarah scroll-layout contract to the packaged corpus. */
class HaftarahScrollLayoutTest {
    private val torahLayout =
        repositoryFile("web/bible-on-site/src/data/parasha/torah-scroll-layout.json").inputStream()
            .use(TorahScrollLayout::load)

    /** Every published Haftarah variant is written once, in order, on rows that fit the column. */
    @Test
    fun writesEveryPasukOnceInOrderOnRowsThatFit() = withDatabase { database, loadPasukim ->
        val haftarot = ParashaCatalogLoader.load(database).units.flatMap { it.haftarot }
        assertTrue(haftarot.size > MIN_EXPECTED_VARIANTS)
        for (haftarah in haftarot) {
            val columns = columnsOf(haftarah, loadPasukim)
            val rows = columns.flatMap { it.rows }
            val pesukim = rows.flatMap { row ->
                row.pasukStarts.map { it.perekId to it.pasuk }
            }
            val expected = haftarah.ranges.flatMap { range -> expectedPesukim(range, loadPasukim) }

            assertEquals("wrong pesukim in ${haftarah.id}", expected, pesukim)
            assertTrue(rows.all { it.blocks.isNotEmpty() })
            assertTrue(
                "wide row in ${haftarah.id}",
                rows.all { HaftarahScrollLayout.writtenWidth(it) <= HaftarahScrollLayout.COLUMN_WIDTH_EMS },
            )
            val heights = columns.map { it.rows.size }
            assertTrue(heights.max() <= HaftarahScrollLayout.MAX_ROWS)
            assertEquals(0, tiqqunUnitStartRow(columns.first()))
        }
    }

    /** The even-row layout leaves fewer than two percent of filled rows very short. */
    @Test
    fun stretchesFewRowsByMoreThanASixth() = withDatabase { database, loadPasukim ->
        val shares = ParashaCatalogLoader.load(database).units
            .flatMap { it.haftarot }
            .flatMap { columnsOf(it, loadPasukim) }
            .flatMap { column ->
                column.rows
                    .filter { row -> !row.isOpen && row.blocks.size == 1 }
                    .map { row -> HaftarahScrollLayout.writtenWidth(row) / HaftarahScrollLayout.COLUMN_WIDTH_EMS }
            }

        val loose = shares.filter { it < LOOSE_ROW_SHARE }
        assertTrue(loose.size.toDouble() / shares.size < LOOSE_ROW_RATIO_LIMIT)
    }

    /** The first published Haftarah keeps at least one open-section row end. */
    @Test
    fun endsRowsAtOpenSections() = withDatabase { database, loadPasukim ->
        val haftarah = ParashaCatalogLoader.load(database).units.first().haftarot.first()
        val columns = columnsOf(haftarah, loadPasukim)

        assertTrue(columns.first().rows.any { it.isOpen })
    }

    private fun columnsOf(haftarah: AuxiliaryReading, loadPasukim: (Int) -> List<Pasuk>) =
        HaftarahScrollLayout.columnsFor(haftarah.ranges, loadPasukim, torahLayout)

    private fun expectedPesukim(range: ScriptureRange, loadPasukim: (Int) -> List<Pasuk>): List<Pair<Int, Int>> {
        val found = mutableListOf<Pair<Int, Int>>()
        for (perekId in range.startPerekId..range.endPerekId) {
            val from = if (perekId == range.startPerekId) range.startPasuk else 1
            val to = if (perekId == range.endPerekId) range.endPasuk else loadPasukim(perekId).size
            for (pasuk in from..to) {
                found += perekId to pasuk
            }
        }
        return found
    }

    private fun withDatabase(block: (SqliteDatabase, (Int) -> List<Pasuk>) -> Unit) {
        val file = repositoryFile("app/BibleOnSite/Resources/Raw/sefaria-dump-5784-sivan-4.tanah_view.sqlite")
        JdbcSqliteDatabase.Factory.openReadOnly(file).use { database ->
            val cache = mutableMapOf<Int, List<Pasuk>>()
            block(database) { perekId -> cache.getOrPut(perekId) { PesukimLoader.load(database, perekId) } }
        }
    }

    private companion object {
        const val MIN_EXPECTED_VARIANTS = 90
        const val LOOSE_ROW_SHARE = 0.85
        const val LOOSE_ROW_RATIO_LIMIT = 0.02
    }
}
