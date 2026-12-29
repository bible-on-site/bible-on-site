package com.tanah.daily929.dev.parasha

import com.tanah.daily929.dev.calendar.GregorianCivilArithmetic
import com.tanah.daily929.dev.calendar.HebrewCalendar
import com.tanah.daily929.dev.content.BundledContentDatabaseContracts
import com.tanah.daily929.dev.content.JdbcSqliteDatabase
import com.tanah.daily929.dev.content.repositoryFile
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

/** Weekly-jump targets and perek-target resume against the golden parasha catalog. */
class ParashaWeeklyTargetTest {
    /** A regular weekly reading lands on its own parasha unit. */
    @Test
    fun `regular weekly target resolves the parasha unit and display title`() {
        val target = resolveWeeklyParasha(loadCatalog(), hebrewDateNumber(2024, 10, 26))

        assertNotNull(target)
        assertEquals(1, target?.unitId)
        assertEquals("פרשת בראשית", target?.readingTitle)
        assertNull(target?.holidayName)
        assertNull(target?.holidayShabbatDate)
    }

    /** Joined weeks keep both portions in the title while landing on the first constituent. */
    @Test
    fun `joined weekly target keeps both portions and lands on the first`() {
        val target = resolveWeeklyParasha(loadCatalog(), hebrewDateNumber(2020, 3, 21))

        assertNotNull(target)
        assertEquals(22, target?.unitId)
        assertEquals("פרשת ויקהל-פקודי", target?.readingTitle)
    }

    /** A festival Shabbat offers the next ordinary reading and carries the displacement facts. */
    @Test
    fun `festival weekly target names the holiday and next regular reading`() {
        val target = resolveWeeklyParasha(loadCatalog(), hebrewDateNumber(2024, 10, 19))

        assertNotNull(target)
        assertEquals(1, target?.unitId)
        assertEquals("סוכות", target?.holidayName)
        assertNotNull(target?.holidayShabbatDate)
    }

    /** Last-learnt perek resume uses the parasha containing that perek's first pasuk. */
    @Test
    fun `initial unit resumes at the parasha containing the first pasuk of the last learnt perek`() {
        val catalog = loadCatalog()

        assertEquals(1, catalog.initialUnit(null)?.unitId)
        assertEquals(1, catalog.initialUnit(1)?.unitId)
        assertEquals(2, catalog.initialUnit(7)?.unitId)
        assertEquals(1, catalog.initialUnit(188)?.unitId)
    }

    /** Reader targets resolve explicit units first, then perek deep links, then the resume unit. */
    @Test
    fun `reader target resolution follows unit perek then resume precedence`() {
        val catalog = loadCatalog()

        assertEquals(3, catalog.resolveUnit(unitId = 3, targetPerekId = 7, lastLearntPerek = 1)?.unitId)
        assertEquals(2, catalog.resolveUnit(targetPerekId = 7, lastLearntPerek = 1)?.unitId)
        assertEquals(1, catalog.resolveUnit(lastLearntPerek = 1)?.unitId)
    }

    private fun hebrewDateNumber(year: Int, month: Int, day: Int): Int {
        val unixDays = GregorianCivilArithmetic.gregorianToUnixDays(year, month, day)
        return HebrewCalendar.unixDaysToHebrew(unixDays).toDateNumber()
    }

    private fun loadCatalog(): ParashaCatalog {
        val dbFile = repositoryFile(
            "app/BibleOnSite/Resources/Raw/${BundledContentDatabaseContracts.TANAH_VIEW_FILE_NAME}",
        )
        return JdbcSqliteDatabase.Factory.openReadOnly(dbFile).use { database ->
            ParashaCatalogLoader.load(database)
        }
    }
}
