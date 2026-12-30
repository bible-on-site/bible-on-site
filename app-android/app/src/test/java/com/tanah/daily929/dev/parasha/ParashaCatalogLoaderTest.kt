package com.tanah.daily929.dev.parasha

import com.tanah.daily929.dev.content.BundledContentDatabaseContracts
import com.tanah.daily929.dev.content.JdbcSqliteDatabase
import com.tanah.daily929.dev.content.SqliteAccessException
import com.tanah.daily929.dev.content.SqliteDatabase
import com.tanah.daily929.dev.content.SqliteRow
import com.tanah.daily929.dev.content.repositoryFile
import com.tanah.daily929.dev.shell.parasha.parashaReaderActions
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private const val TOTAL_PARASHIYOT = 54
private const val TORAH_SEFARIM_COUNT = 5
private const val BERESHIT = "בראשית"

/**
 * Golden loader tests for [ParashaCatalogLoader] against the real bundled
 * `tanah_view.sqlite` database plus graceful-degradation checks.
 */
class ParashaCatalogLoaderTest {

    /** Golden database loads all 54 weekly parashiyot across the 5 Torah sefarim. */
    @Test
    fun `golden database loads all 54 parashiyot grouped into 5 Torah sefarim`() {
        val catalog = loadGoldenParashaCatalog()

        assertTrue(catalog.isAvailable)
        assertEquals(TOTAL_PARASHIYOT, catalog.units.size)
        val groups = catalog.seferGroups()
        assertEquals(TORAH_SEFARIM_COUNT, groups.size)
        assertEquals(BERESHIT, groups.first().seferName)
        assertEquals("דברים", groups.last().seferName)

        val first = catalog.getParasha(1)!!
        assertEquals(BERESHIT, first.heading)
        assertEquals(BERESHIT, first.slug)
        assertEquals(1, first.torahRange.startPerekId)
        assertEquals(1, first.torahRange.startPasuk)
        assertTrue(first.haftarot.isNotEmpty())
        assertTrue(first.aliyahLayers.isNotEmpty())
    }

    /** Haftarah variants stay unmerged and joined parashiyot carry their own aliyah layers. */
    @Test
    fun `golden database preserves unmerged haftara variants and joined aliyah layers`() {
        val catalog = loadGoldenParashaCatalog()

        val multiHaftara = catalog.units.filter { it.haftarot.size > 1 }
        assertTrue("Expected parashiyot with multiple unmerged Haftarah variants", multiHaftara.isNotEmpty())

        val joinedLayers = catalog.units.flatMap { it.aliyahLayers }.filter { it.readingKind == "joined" }
        assertTrue("Expected joined parasha aliyah layers", joinedLayers.isNotEmpty())

        val customSubstitutes = catalog.units.flatMap { it.aliyahLayers }.filter { it.customId != null }
        assertTrue("Expected custom aliyah substitute layers", customSubstitutes.isNotEmpty())
    }

    /** Adjacent navigation and canonical pasuk containment resolve accurately. */
    @Test
    fun `adjacent units and pasuk containment resolve accurately`() {
        val catalog = loadGoldenParashaCatalog()

        val (prevFirst, nextFirst) = catalog.adjacentUnits(1)
        assertNull(prevFirst)
        assertEquals(2, nextFirst?.unitId)

        val (prevLast, nextLast) = catalog.adjacentUnits(TOTAL_PARASHIYOT)
        assertEquals(TOTAL_PARASHIYOT - 1, prevLast?.unitId)
        assertNull(nextLast)

        val containing = catalog.parashaContainingPasuk(perekId = 1, pasuk = 1)
        assertNotNull(containing)
        assertEquals(1, containing?.unitId)
    }

    /** Missing reading-unit tables degrade to an empty catalog instead of throwing. */
    @Test
    fun `missing reading unit tables degrade to an empty catalog`() {
        val failingDb = object : SqliteDatabase {
            override fun <T> query(sql: String, arguments: List<String?>, mapper: (SqliteRow) -> T): List<T> {
                throw SqliteAccessException("no such table: tanah_reading_unit", IllegalStateException("missing"))
            }

            override fun close() = Unit
        }
        val catalog = ParashaCatalogLoader.load(failingDb)
        assertFalse(catalog.isAvailable)
        assertTrue(catalog.units.isEmpty())
    }

    /** Only existing adjacent units can be selected by shared reader controls. */
    @Test
    fun `reader actions select adjacent units without wrapping around`() {
        val catalog = loadGoldenParashaCatalog()
        val selections = mutableListOf<Int>()
        val first = parashaReaderActions(catalog.adjacentUnits(1)) { selections.add(it) }
        val middle = parashaReaderActions(catalog.adjacentUnits(2)) { selections.add(it) }
        val last = parashaReaderActions(catalog.adjacentUnits(TOTAL_PARASHIYOT)) { selections.add(it) }

        assertNull(first.previous)
        checkNotNull(first.next).invoke()
        checkNotNull(middle.previous).invoke()
        checkNotNull(middle.next).invoke()
        assertNull(last.next)
        checkNotNull(last.previous).invoke()
        assertEquals(listOf(2, 1, 3, TOTAL_PARASHIYOT - 1), selections)
    }

    /** Empty catalogs and stale unit ids do not expose navigation actions. */
    @Test
    fun `reader actions are absent when the catalog or unit is missing`() {
        for (catalog in listOf(ParashaCatalog(emptyList()), loadGoldenParashaCatalog())) {
            val actions = parashaReaderActions(catalog.adjacentUnits(0)) { error("Unexpected selection: $it") }
            assertNull(actions.previous)
            assertNull(actions.next)
        }
    }

    private fun loadGoldenParashaCatalog(): ParashaCatalog {
        val dbFile = repositoryFile(
            "app/BibleOnSite/Resources/Raw/${BundledContentDatabaseContracts.TANAH_VIEW_FILE_NAME}",
        )
        return JdbcSqliteDatabase.Factory.openReadOnly(dbFile).use { database ->
            ParashaCatalogLoader.load(database)
        }
    }
}
