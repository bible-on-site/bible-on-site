package com.tanah.daily929.dev.shell.search

import com.tanah.daily929.dev.catalog.CatalogPerek
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.content.SqliteAccessException
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.network.SearchArticlesOperation
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.data.PasukSegment
import com.tanah.daily929.dev.reader.perushim.InvalidPerushNoteBlobException
import com.tanah.daily929.dev.reader.perushim.Perush
import com.tanah.daily929.dev.reader.perushim.PerushNoteRecord
import com.tanah.daily929.dev.reader.perushim.PerushimNotesAvailability
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

internal class GlobalContentSearchTest {
    private val catalog = PerekCatalog(
        mapOf(
            2 to CatalogPerek(2, 1, BERESHIT, 2, null, "", 25),
            1 to CatalogPerek(1, 1, BERESHIT, 1, null, "", 31),
        ),
    )
    private val search = GlobalContentSearch(catalog)

    @Test
    fun `matches normalized verses with highlighted snippets and canonical reader anchors`() = runBlocking {
        val hits = search.findPesukim("וִיהִי אוֹר") { ids, visit ->
            ids.forEach { id ->
                visit(listOf(Pasuk(id, 3, "וַיֹּאמֶר אֱלֹהִים יְהִי אוֹר וַיְהִי־אוֹר", emptyList())))
            }
        }.hits

        assertEquals(listOf("בראשית א ג", "בראשית ב ג"), hits.map { it.title })
        assertEquals(GlobalSearchKind.PASUK, hits.first().kind)
        assertEquals("ויהי אור", hits.first().subtitle.substring(checkNotNull(hits.first().snippetMatch)))
        assertEquals(reader(1, 3), hits.first().route)
        assertTrue(search.findPesukim("אין התאמה") { _, _ -> error("Verses were already indexed") }.hits.isEmpty())
    }

    @Test
    fun `returns empty without loading and reports a local database error`() = runBlocking {
        assertEquals(ContentSearchResult(), search.findPesukim("  ״  ") { _, _ -> error("Empty query read data") })
        val failed = search.findPesukim(OR) { _, _ -> throw SqliteAccessException("Unusable", IllegalStateException()) }
        assertTrue(failed.hits.isEmpty())
        assertNotNull(failed.status)
    }

    @Test
    fun `matches real phrases across either spelling but never mixes spellings`() = runBlocking {
        val segments = listOf(
            PasukSegment(PasukSegment.Type.QRI, "וַיֹּאמֶר", null),
            PasukSegment(PasukSegment.Type.KTIV, "הוצא", 1),
            PasukSegment(PasukSegment.Type.QRI, "הַיְצֵא", -1),
            PasukSegment(PasukSegment.Type.QRI, "אֶת", null),
        )
        val writtenPhrase = "ויאמר הוצא את"
        val readPhrase = "ויאמר היצא את"
        val crossSpelling = search.findPesukim("הוצא היצא") { _, visit ->
            visit(listOf(
                Pasuk(1, 1, "את הוצא ויאמר", emptyList()),
                Pasuk(1, 2, "את היצא ויאמר", emptyList()),
                Pasuk(1, 3, "ויאמר הוצא היצא את", segments),
            ))
        }

        assertTrue(crossSpelling.hits.isEmpty())
        for (phrase in listOf(writtenPhrase, readPhrase)) {
            val hits = search.findPesukim(phrase) { _, _ -> error("Verses were already indexed") }.hits
            assertEquals(2, hits.size)
            assertEquals(reader(1, 3), hits.first().route)
            assertEquals(phrase, hits.first().subtitle.substring(checkNotNull(hits.first().snippetMatch)))
        }
    }

    @Test
    fun `returns installed notes by relevance then commentary priority and canonical order`() = runBlocking {
        val installed = source { perek, visit ->
            visit(PerushNoteRecord(2, 1, 0, OR))
            visit(PerushNoteRecord(1, 3, 0, "<b>אוֹר</b>"))
            if (perek == 1) visit(PerushNoteRecord(1, 1, 0, "מאור"))
        }
        val matches = search.findPerushim(OR, installed)
        assertNull(matches.status)
        assertEquals(
            listOf(
                "רשי - בראשית א ג", "רשי - בראשית ב ג", "מאוחר - בראשית א א",
                "מאוחר - בראשית ב א", "רשי - בראשית א א",
            ),
            matches.hits.map { it.title },
        )
        assertTrue(matches.hits.all { it.kind == GlobalSearchKind.PERUSH })
        assertEquals(reader(1, 3), matches.hits.first().route)
        assertEquals(OR, matches.hits.first().subtitle)
    }

    @Test
    fun `skips absent packs and reports read errors without claiming the pack is missing`() = runBlocking {
        val missing = source(PerushimNotesAvailability.MISSING) { _, _ -> error("Missing pack searched") }
        assertEquals(ContentSearchResult(status = PERUSH_DOWNLOAD_HINT), search.findPerushim(OR, missing))
        val corrupt = source { _, _ -> throw InvalidPerushNoteBlobException("Corrupt") }
        val failed = search.findPerushim(OR, corrupt)
        assertTrue(failed.hits.isEmpty())
        assertEquals("חיפוש פירושים אינו זמין כרגע", failed.status)
    }

    @Test
    fun `merges local and remote hits below screens without deduping reader routes`() = runBlocking {
        val query = "מסורה"
        val screens = GlobalSearchIndex(catalog).find(query, setOf(GlobalSearchKind.SCREEN))
        val verses = search.findPesukim(query) { _, visit -> visit(listOf(Pasuk(1, 3, query, emptyList()))) }.hits
        val notes = search.findPerushim(query, source { id, visit ->
            if (id == 1) visit(PerushNoteRecord(1, 3, 0, query))
        }).hits
        val article = SearchArticlesOperation.Hit(1, 1, query, null, null, query, 1.0, 1.0, 1.0, null)
        val pedia = GlobalSearchHit(query, "", ShellRoute.TanahpediaEntry("masora"))
        val visible = visibleGlobalSearchHits(screens + verses + notes, listOf(pedia), 10)
        val merged = mergeArticleSearchHits(visible, listOf(article), query)
        assertEquals(
            listOf(GlobalSearchKind.SCREEN, GlobalSearchKind.PASUK, GlobalSearchKind.PERUSH,
                GlobalSearchKind.TANAHPEDIA, GlobalSearchKind.ARTICLE),
            merged.map { it.kind },
        )
    }

    private fun reader(perekId: Int, pasuk: Int) =
        ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.SEARCH, perekId, pasuk)

    private fun source(
        availability: PerushimNotesAvailability = PerushimNotesAvailability.AVAILABLE,
        chapters: (Int, (PerushNoteRecord) -> Unit) -> Unit,
    ) = CommentarySearchSource(
        { availability }, { listOf(Perush(2, "מאוחר", 8), Perush(1, "רשי", 2)) }, chapters,
    ) { it.removePrefix("<b>").removeSuffix("</b>") }

    private companion object {
        const val BERESHIT = "בראשית"
        const val OR = "אור"
    }
}
