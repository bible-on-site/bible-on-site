package com.tanah.daily929.dev.shell.search

import com.tanah.daily929.dev.catalog.CatalogPerek
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.navigation.ShellRoute.ScaffoldDestination
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

internal class GlobalSearchIndexTest {
    @Test
    fun `empty search proposes four destinations without a content catalog`() {
        val results = GlobalSearchIndex(null).find("  ")

        assertEquals(listOf("לוח שנה", "מסורה על הפרק", "הרבנים הכותבים", "ניווט בתנ\"ך"), results.map { it.title })
        assertNull(results.last().route)
    }

    @Test
    fun `screen matching uses all tokens across Hebrew and English without a content catalog`() {
        val index = GlobalSearchIndex(null)

        assertEquals(
            ShellRoute.Scaffold(ScaffoldDestination.LEARNING_CALENDAR),
            index.find("יוֹמִי CALENDAR").single().route,
        )
        assertTrue(index.find("CALENDAR missing").isEmpty())
    }

    @Test
    fun `screen results outrank perek header matches`() {
        val hits = index.find("מסורה")

        assertEquals(
            listOf(ShellRoute.Scaffold(ScaffoldDestination.MASORA), reader(2)),
            hits.map { it.route },
        )
    }

    @Test
    fun `split source matches with digits niqqud and quotes`() {
        val hits = index.find("שְׁמוּאֵל 2 ג׳")

        assertEquals(reader(260), hits.first().route)
        assertEquals("שמואל ב ג", hits.first().title)
    }

    @Test
    fun `perek whole words outrank partials with ties in canonical order`() {
        assertEquals(listOf(reader(2), reader(3), reader(1)), index.find("אור").map { it.route })
    }

    @Test
    fun `perek references accept the single yod spelling of Tehilim`() {
        assertEquals(reader(567), index.find("תהלים 1").firstOrNull()?.route)
    }

    private fun reader(perekId: Int) = ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.SEARCH, perekId)

    @Test
    fun `local result cap never excludes Tanahpedia hits`() {
        val perakim = (1..70).map { GlobalSearchHit("פרק", "", reader(it)) }
        val entry = GlobalSearchHit("אברהם", "", ShellRoute.TanahpediaEntry("abraham"))

        assertEquals(perakim.take(10) + entry, visibleGlobalSearchHits(perakim, listOf(entry), 10))
        assertEquals(perakim.take(50) + entry, visibleGlobalSearchHits(perakim, listOf(entry), 50))
        assertEquals(listOf(entry), visibleGlobalSearchHits(emptyList(), listOf(entry), 10))
        assertTrue(visibleGlobalSearchHits(emptyList(), emptyList(), 10).isEmpty())
    }

    @Test
    fun `fifty verses leave room for commentary while preserving screens and kind filters`() {
        val screen = GlobalSearchHit("מסורה", "", ShellRoute.Scaffold(ScaffoldDestination.MASORA))
        val verses = (1..50).map { GlobalSearchHit("פסוק $it", "", reader(it), kind = GlobalSearchKind.PASUK) }
        val notes = (1..2).map { GlobalSearchHit("פירוש $it", "", reader(it), kind = GlobalSearchKind.PERUSH) }
        val local = listOf(screen) + verses + notes
        val fullPage = visibleGlobalSearchHits(local, emptyList(), MAX_LOCAL_SEARCH_RESULTS)

        assertEquals(listOf(screen) + verses.take(47) + notes, fullPage)
        assertEquals(fullPage.take(10), visibleGlobalSearchHits(local, emptyList(), 10))
        assertEquals(verses, visibleGlobalSearchHits(local, emptyList(), 50, setOf(GlobalSearchKind.PASUK)))
    }

    private val index = GlobalSearchIndex(
        PerekCatalog(
            listOf(
                CatalogPerek(3, 1, BERESHIT, 3, null, "ויהי אור", 24),
                CatalogPerek(1, 1, BERESHIT, 1, null, "אורות", 31),
                CatalogPerek(2, 1, BERESHIT, 2, null, "אור מסורה", 25),
                CatalogPerek(260, 8, "שמואל", 3, 2, "", 39),
                CatalogPerek(567, 27, "תהילים", 1, null, "", 6),
            ).associateBy { it.perekId },
        ),
    )

    private companion object {
        const val BERESHIT = "בראשית"
    }
}
