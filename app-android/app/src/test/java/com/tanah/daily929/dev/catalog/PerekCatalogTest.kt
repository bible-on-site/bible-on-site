package com.tanah.daily929.dev.catalog

import com.tanah.daily929.dev.content.BundledContentDatabaseContracts
import com.tanah.daily929.dev.content.JdbcSqliteDatabase
import com.tanah.daily929.dev.content.repositoryFile
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private const val BERESHIT = "בראשית"

/**
 * Golden catalog coverage against the real bundled production snapshot:
 * the shared database is the contract, so the loader proves itself against
 * the actual bytes the app ships.
 */
class PerekCatalogTest {

    /** Golden snapshot loads the canonical 929-perek inventory. */
    @Test
    fun `golden snapshot loads the canonical 929-perek inventory`() {
        val catalog = loadGoldenCatalog()

        assertEquals(929, catalog.perakim.size)
        val first = catalog.getPerek(1)!!
        assertEquals(BERESHIT, first.seferName)
        assertEquals(1, first.perekNumber)
        assertNull(first.additional)
        assertEquals(31, first.pasukCount)
    }

    /** Split-book perakim carry their additional and per-split ordinal. */
    @Test
    fun `split-book perakim carry their additional and per-split ordinal`() {
        val catalog = loadGoldenCatalog()

        // שמואל ב ג is global perek 260: additional ב (2), third perek of the split.
        val shmuelBetGimel = catalog.perakim.entries.first { (_, perek) ->
            perek.seferName == "שמואל" && perek.additional == 2 && perek.perekNumber == 3
        }.value
        assertEquals("שמואל ב ג", catalog.perekSource(shmuelBetGimel.perekId))

        // שמואל א ג is in the first split.
        val shmuelAlefGimel = catalog.perakim.entries.first { (_, perek) ->
            perek.seferName == "שמואל" && perek.additional == 1 && perek.perekNumber == 3
        }.value
        assertEquals("שמואל א ג", catalog.perekSource(shmuelAlefGimel.perekId))
    }

    /** Ezra and Nehemiah preserve their distinguishing prefixes and distinct targets. */
    @Test
    fun `ezra and nehemiah preserve their distinguishing prefixes and distinct targets`() {
        val catalog = loadGoldenCatalog()

        val ezraOne = catalog.getPerek(842)!!
        val nehemiahOne = catalog.getPerek(852)!!
        assertEquals(70, ezraOne.additional)
        assertEquals(50, nehemiahOne.additional)
        assertEquals("עזרא ע א", catalog.perekSource(ezraOne.perekId))
        assertEquals("עזרא נ א", catalog.perekSource(nehemiahOne.perekId))
    }

    /** Perek source formats with gematria numerals including the fifteen substitution. */
    @Test
    fun `perek source formats with gematria numerals including the fifteen substitution`() {
        val catalog = loadGoldenCatalog()

        // בראשית טו — perek 15 uses the טו substitution for the divine-name shape.
        val bereshit15 = catalog.perakim.entries.first { (_, perek) ->
            perek.seferName == BERESHIT && perek.perekNumber == 15
        }.value
        assertEquals("בראשית טו", catalog.perekSource(bereshit15.perekId))
        // בראשית טז — perek 16 uses טז.
        val bereshit16 = catalog.perakim.entries.first { (_, perek) ->
            perek.seferName == BERESHIT && perek.perekNumber == 16
        }.value
        assertEquals("בראשית טז", catalog.perekSource(bereshit16.perekId))
        assertNull(catalog.perekSource(9999))
    }

    /** Every perek carries a positive pasuk count. */
    @Test
    fun `every perek carries a positive pasuk count`() {
        val catalog = loadGoldenCatalog()

        val empty = catalog.perakim.values.filter { it.pasukCount <= 0 }
        assertTrue("perakim without pesukim: ${empty.map { it.perekId }}", empty.isEmpty())
        // תהילים קיז (117) is famously the shortest perek — two pesukim.
        // The database spells the sefer with the double-yod form תהילים.
        val tehilim117 = catalog.perakim.values.first {
            it.seferName == "תהילים" && it.perekNumber == 117
        }
        assertEquals(2, tehilim117.pasukCount)
    }

    /** Home resolution prefers a valid last-learnt only in last-learnt mode. */
    @Test
    fun `home resolution prefers a valid last-learnt only in last-learnt mode`() {
        val catalog = loadGoldenCatalog()

        val lastLearnt = catalog.homePerekResolution(
            PerekCatalog.PEREK_TO_LOAD_LAST_LEARNT,
            lastLearntPerek = 154,
            todaysPerekId = 200,
        )
        assertEquals(154, lastLearnt.perek?.perekId)
        assertTrue(lastLearnt.isLastLearnt)

        val todaysMode = catalog.homePerekResolution(
            PerekCatalog.PEREK_TO_LOAD_TODAYS,
            lastLearntPerek = 154,
            todaysPerekId = 200,
        )
        assertEquals(200, todaysMode.perek?.perekId)
        assertEquals(false, todaysMode.isLastLearnt)

        // A last-learnt id absent from the catalog falls back to today's resolution.
        val invalidLastLearnt = catalog.homePerekResolution(
            PerekCatalog.PEREK_TO_LOAD_LAST_LEARNT,
            lastLearntPerek = 9999,
            todaysPerekId = 200,
        )
        assertEquals(200, invalidLastLearnt.perek?.perekId)
        assertEquals(false, invalidLastLearnt.isLastLearnt)
    }

    private fun loadGoldenCatalog(): PerekCatalog {
        val database = JdbcSqliteDatabase.Factory.openReadOnly(
            repositoryFile("app/BibleOnSite/Resources/Raw/${BundledContentDatabaseContracts.TANAH_VIEW_FILE_NAME}"),
        )
        database.use { opened ->
            return PerekCatalogLoader.load(opened)
        }
    }
}
