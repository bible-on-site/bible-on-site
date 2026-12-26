package com.tanah.daily929.dev.masora

import com.tanah.daily929.dev.content.JdbcSqliteDatabase
import com.tanah.daily929.dev.content.repositoryFile
import com.tanah.daily929.dev.content.withTemporaryDirectory
import java.io.File
import java.sql.DriverManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Exercises the real bundled Masora query and catalog indexes through SQLite. */
class MasoraUnitLoaderTest {
    /** The packaged corpus is ordered, grouped, and not mixed with other divisions. */
    @Test
    fun loadsBundledMasoraUnits() {
        val file = repositoryFile("app/BibleOnSite/Resources/Raw/sefaria-dump-5784-sivan-4.tanah_view.sqlite")
        val catalog = JdbcSqliteDatabase.Factory.openReadOnly(file).use(MasoraUnitLoader::load)
        val first = catalog.units.first()
        val last = catalog.units.last()

        assertEquals(listOf("בראשית", "שמות"), catalog.sefarim.values.take(2))
        assertEquals("בראשית פרשה א", first.heading)
        assertEquals("פרשה פתוחה", first.closingBreakLabel)
        assertEquals(MasoraUnitRange(1, 1, null, 1, 5, 13), first.ranges.single())
        assertEquals(catalog.units[1], catalog.nextUnit(first.unitId))
        assertEquals(first, catalog.previousUnit(catalog.units[1].unitId))
        assertNull(catalog.previousUnit(first.unitId))
        assertNull(catalog.nextUnit(last.unitId))
        assertNull(catalog.nextUnit(-1))
        assertEquals("", last.closingBreakLabel)
        assertEquals(first, catalog.unitById[first.unitId])
        assertEquals("פרשה סתומה", catalog.unitsForSefer(2)[1].closingBreakLabel)
        assertTrue(catalog.unitsForSefer(-1).isEmpty())
    }

    /** Resume uses the containing unit, including perek boundaries, or falls back to the first unit. */
    @Test
    fun resumesAtTheUnitContainingTheFirstPasukOfTheLastLearntPerek() {
        val first = MasoraUnit(1, 1, "בראשית", "ראשונה", null, listOf(MasoraUnitRange(1, 1, null, 2, 5, null)))
        val spanning = first.copy(unitId = 2, ranges = listOf(MasoraUnitRange(2, 5, null, 4, 1, 2)))
        val following = first.copy(unitId = 3, ranges = listOf(MasoraUnitRange(4, 1, 3, 5, 8, null)))
        val catalog = MasoraCatalog(listOf(first, spanning, following))

        assertEquals(first, catalog.initialUnit(null))
        assertEquals(first, catalog.initialUnit(2))
        assertEquals(spanning, catalog.initialUnit(3))
        assertEquals(spanning, catalog.initialUnit(4))
        assertEquals(following, catalog.initialUnit(5))
        assertEquals(first, catalog.initialUnit(-1))
        assertNull(MasoraCatalog().initialUnit(1))
    }

    /** Range index controls ordering; auxiliary and non-Masora rows never become display ranges. */
    @Test
    fun filtersAndOrdersPrimaryRanges() = withTemporaryDirectory { directory ->
        val file = File(directory, "masora.sqlite")
        writeFixture(file) { statement ->
            statement.execute("INSERT INTO tanah_sefer VALUES (1, 'בראשית')")
            statement.execute("INSERT INTO tanah_reading_unit VALUES ('masora', 1, 1, 'ראשונה', NULL)")
            statement.execute("INSERT INTO tanah_reading_unit VALUES ('other', 2, 1, 'אחרת', NULL)")
            statement.execute(rangeInsert(MASORA_DIVISION, 1, 1, null, 12))
            statement.execute(rangeInsert(MASORA_DIVISION, 1, 2, 1, 13))
            statement.execute(rangeInsert(MASORA_DIVISION, 1, 0, null, 11))
            statement.execute(rangeInsert("other", 2, 0, null, 10))
        }
        val unit = JdbcSqliteDatabase.Factory.openReadOnly(file).use(MasoraUnitLoader::load).units.single()
        assertEquals(listOf(11, 12), unit.ranges.map { it.startPasuk })
    }

    /** Missing tables and a present-but-empty catalog both yield the unavailable state. */
    @Test
    fun returnsEmptyCatalogForMissingTablesOrRows() = withTemporaryDirectory { directory ->
        val missing = File(directory, "missing-tables.sqlite")
        DriverManager.getConnection("jdbc:sqlite:${missing.absolutePath}").close()
        val empty = File(directory, "empty-tables.sqlite")
        writeFixture(empty) {}

        for (file in listOf(missing, empty)) {
            val catalog = JdbcSqliteDatabase.Factory.openReadOnly(file).use(MasoraUnitLoader::load)
            assertTrue(catalog.units.isEmpty())
            assertTrue(catalog.unitById.isEmpty())
            assertTrue(catalog.sefarim.isEmpty())
        }
    }

    private fun rangeInsert(division: String, unit: Int, index: Int, auxiliary: Int?, pasuk: Int): String =
        "INSERT INTO tanah_reading_unit_range VALUES ('$division', $unit, $index, $auxiliary, 1, $pasuk, NULL, 1, $pasuk, NULL)"

    private fun writeFixture(file: File, insertRows: (java.sql.Statement) -> Unit) {
        DriverManager.getConnection("jdbc:sqlite:${file.absolutePath}").use { connection ->
            connection.createStatement().use { statement ->
                statement.execute("CREATE TABLE tanah_sefer (id INTEGER, name TEXT)")
                statement.execute(
                    "CREATE TABLE tanah_reading_unit " +
                        "(division_id TEXT, unit_id INTEGER, sefer_id INTEGER, heading TEXT, closing_break TEXT)",
                )
                statement.execute(
                    "CREATE TABLE tanah_reading_unit_range (division_id TEXT, unit_id INTEGER, range_index INTEGER, " +
                        "auxiliary_ordinal INTEGER, start_perek_id INTEGER, start_pasuk INTEGER, " +
                        "start_segment_index INTEGER, end_perek_id INTEGER, end_pasuk INTEGER, " +
                        "end_segment_index INTEGER)",
                )
                insertRows(statement)
            }
        }
    }

    private companion object {
        const val MASORA_DIVISION = "masora"
    }
}
