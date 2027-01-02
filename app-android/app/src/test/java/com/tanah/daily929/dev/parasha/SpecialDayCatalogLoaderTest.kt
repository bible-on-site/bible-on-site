package com.tanah.daily929.dev.parasha

import com.tanah.daily929.dev.catalog.PerekCatalogLoader
import com.tanah.daily929.dev.content.JdbcSqliteDatabase
import com.tanah.daily929.dev.content.repositoryFile
import com.tanah.daily929.dev.shell.parasha.specialDayListSubtitle
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Verifies the shipped special-day tables and their exact canonical resolution in the packaged database. */
class SpecialDayCatalogLoaderTest {
    /** The catalog carries all 46 Eretz-Yisrael occasions in the website's curated groups. */
    @Test
    fun loadsEveryOccasionInCuratedGroups() = withCatalog { catalog, _ ->
        assertEquals(46, catalog.specialDays.size)
        assertEquals(
            listOf("תשרי", "חנוכה וארבע פרשיות", "פסח ושבועות", "צומות", "ראש חודש ושבתות מיוחדות"),
            catalog.specialDayGroups().map { it.name },
        )
        assertEquals(43, catalog.specialDays.count { it.divisions.isNotEmpty() })
        for (slug in HAFTARAH_ONLY_SLUGS) {
            val reading = catalog.specialDay(slug)
            assertNotNull(reading)
            assertTrue(reading!!.scrolls.isEmpty())
            assertTrue(reading.divisions.isEmpty())
            assertTrue(reading.occasion.haftarot.isNotEmpty())
        }
        for (diasporaOnly in listOf("פסח-יום-ב", "פסח-יום-ח", "שבועות-יום-ב", "שמיני-עצרת-חוץ-לארץ")) {
            assertEquals(null, catalog.specialDay(diasporaOnly))
        }
    }

    /** שמחת תורה resolves three scrolls and merges the first scroll's contiguous aliyot. */
    @Test
    fun resolvesSimchatTorahAsThreeScrolls() = withCatalog { catalog, _ ->
        val reading = checkNotNull(catalog.specialDay("שמחת-תורה"))

        assertEquals(3, reading.scrolls.size)
        assertEquals(listOf(range(186, 1, 187, 12)), reading.scrolls[0])
        assertEquals(listOf(range(1, 1, 2, 3)), reading.scrolls[1])
        assertEquals(listOf(range(146, 35, 147, 1)), reading.scrolls[2])
        assertEquals(listOf("weekday", "shabbat"), reading.divisions.map { it.id })
        assertEquals(8, reading.divisions[0].aliyot.size)
        assertEquals(9, reading.divisions[1].aliyot.size)
        assertEquals(listOf(0, 1, 2), reading.divisions[0].aliyot.takeLast(3).map { it.scroll })
        assertEquals(2, reading.occasion.haftarot.size)
        assertEquals(listOf("ספרדים ותימנים", "אשכנזים"), reading.occasion.haftarot.map { it.label })
        assertTrue(reading.occasion.haftarot.all { it.note != null })
    }

    /** חול המועד סוכות keeps עדות המזרח first and unifies the weekday offerings in one physical scroll. */
    @Test
    fun resolvesCholHamoedSukkotCustomsAndOfferingRanges() = withCatalog { catalog, _ ->
        val reading = checkNotNull(catalog.specialDay("חול-המועד-סוכות-יום-א"))

        assertEquals(listOf("edot-hamizrah", "ashkenaz"), reading.divisions.map { it.id })
        assertEquals(listOf(range(146, 17, 146, 25)), reading.scrolls[0])
        assertEquals("edot-hamizrah", selectTiqqunDivision(reading.divisions, null, "all")?.id)
        assertEquals("ashkenaz", selectTiqqunDivision(reading.divisions, null, "חב\"ד")?.id)
        val edot = reading.divisions[0]
        assertEquals(4, edot.aliyot.size)
        assertTrue(edot.aliyot.all { it.range == range(146, 17, 146, 19) })
    }

    /** שבת חול המועד סוכות carries the week-dependent offering divisions exactly. */
    @Test
    fun resolvesShabbatCholHamoedSukkotWeekVariants() = withCatalog { catalog, _ ->
        val reading = checkNotNull(catalog.specialDay("שבת-חול-המועד-סוכות"))

        assertEquals(2, reading.scrolls.size)
        assertEquals(listOf(range(83, 12, 84, 26)), reading.scrolls[0])
        assertEquals(listOf("day-2", "day-4", "day-5"), reading.divisions.map { it.id })
        assertEquals(range(146, 20, 146, 22), maftirRange(reading, "day-2"))
        assertEquals(range(146, 26, 146, 28), maftirRange(reading, "day-4"))
        assertEquals(range(146, 29, 146, 31), maftirRange(reading, "day-5"))
        assertTrue(reading.divisions.flatMap { it.aliyot }.filter { it.role == "maftir" }.all { it.scroll == 1 })
    }

    /** שבת שקלים hides the unused first special scroll and shifts physical scroll titles. */
    @Test
    fun resolvesShekalimScrollUseAndListReference() = withCatalog { catalog, perekCatalog ->
        val reading = checkNotNull(catalog.specialDay("שבת-שקלים"))
        val ordinary = reading.divisions.first { it.id == "shabbat" }
        val roshChodesh = reading.divisions.first { it.id == "rosh-chodesh" }

        assertEquals(2, reading.scrolls.size)
        assertEquals(listOf(range(145, 9, 145, 15)), reading.scrolls[0])
        assertEquals(listOf(range(80, 11, 80, 16)), reading.scrolls[1])
        assertEquals(setOf(1), ordinary.aliyot.mapNotNull { it.scroll }.toSet())
        assertEquals(setOf(0, 1), roshChodesh.aliyot.mapNotNull { it.scroll }.toSet())
        assertEquals("ספר שני", specialDayScrollTitle(1, ordinary.aliyot.mapNotNull { it.scroll }.distinct(), 1))
        assertEquals("ספר שני", specialDayScrollTitle(0, roshChodesh.aliyot.mapNotNull { it.scroll }.distinct(), 1))
        assertEquals("ספר שלישי", specialDayScrollTitle(1, roshChodesh.aliyot.mapNotNull { it.scroll }.distinct(), 1))
        assertEquals("שמות ל יא-טז", specialDayListSubtitle(reading, perekCatalog))
    }

    /** חנוכה ו resolves Rosh Chodesh and the day's offering as two scrolls. */
    @Test
    fun resolvesChanukahSixthDayAsTwoScrolls() = withCatalog { catalog, _ ->
        val reading = checkNotNull(catalog.specialDay("חנוכה-יום-ו"))
        val division = reading.divisions.single()

        assertEquals(2, reading.scrolls.size)
        assertEquals(listOf(range(145, 1, 145, 15)), reading.scrolls[0])
        assertEquals(listOf(range(124, 42, 124, 47)), reading.scrolls[1])
        assertEquals(0, division.aliyot[0].scroll)
        assertEquals(1, division.aliyot[3].scroll)
    }

    /** Haftarah-only rows carry the website's list label. */
    @Test
    fun labelsHaftarahOnlySpecialDays() = withCatalog { catalog, perekCatalog ->
        val reading = checkNotNull(catalog.specialDay("שבת-הגדול"))
        assertEquals("הפטרה", specialDayListSubtitle(reading, perekCatalog))
        assertEquals(
            listOf(range(567, 4, 567, 24), range(567, 23, 567, 23)),
            reading.occasion.haftarot.single().ranges,
        )
    }

    private fun maftirRange(reading: SpecialDayReading, divisionId: String) =
        reading.divisions.first { it.id == divisionId }.aliyot.single { it.role == "maftir" }.range

    private fun withCatalog(block: (ParashaCatalog, com.tanah.daily929.dev.catalog.PerekCatalog) -> Unit) {
        val file = repositoryFile("app/BibleOnSite/Resources/Raw/sefaria-dump-5784-sivan-4.tanah_view.sqlite")
        JdbcSqliteDatabase.Factory.openReadOnly(file).use { database ->
            block(ParashaCatalogLoader.load(database), PerekCatalogLoader.load(database))
        }
    }

    private fun range(startPerek: Int, startPasuk: Int, endPerek: Int, endPasuk: Int) = ScriptureRange(
        startPerekId = startPerek,
        startPasuk = startPasuk,
        endPerekId = endPerek,
        endPasuk = endPasuk,
    )

    private companion object {
        val HAFTARAH_ONLY_SLUGS = listOf("שבת-הגדול", "יום-העצמאות", "שבת-ערב-ראש-חודש")
    }
}
