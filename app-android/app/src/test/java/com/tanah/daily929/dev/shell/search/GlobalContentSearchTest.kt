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
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

internal class GlobalContentSearchTest {
    @get:Rule val temp = TemporaryFolder()
    private val search by lazy { createSearch(temp) }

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
            val hits = search.findPesukim(phrase, limit = 2) { _, _ -> error("Verses were already indexed") }.hits
            assertEquals(2, hits.size)
            assertEquals(reader(1, 3), hits.first().route)
            assertEquals(reader(1, if (phrase == writtenPhrase) 1 else 2), hits.last().route)
            assertEquals(phrase, hits.first().subtitle.substring(checkNotNull(hits.first().snippetMatch)))
        }
    }

    @Test
    fun `returns installed notes by relevance then commentary priority and canonical order`() = runBlocking {
        val delivery = temp.index(
            listOf(Note(1, 1, 2, OR), Note(2, 1, 2, OR), Note(1, 3, 1, OR), Note(2, 3, 1, OR),
                Note(1, 1, 1, "אורי")),
        )
        val installed = source(delivery = delivery) { perek, visit ->
            visit(PerushNoteRecord(2, 1, 0, OR))
            visit(PerushNoteRecord(1, 3, 0, "<b>אוֹר</b>"))
            if (perek == 1) visit(PerushNoteRecord(1, 1, 0, "אורי"))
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
        val corrupt = source(delivery = temp.index(listOf(Note(1, 1, 1, OR)))) { _, _ ->
            throw InvalidPerushNoteBlobException("Corrupt")
        }
        val failed = search.findPerushim(OR, corrupt)
        assertTrue(failed.hits.isEmpty())
        assertEquals("חיפוש פירושים אינו זמין כרגע", failed.status)
    }

    @Test
    fun `merges local and remote hits below screens without deduping reader routes`() = runBlocking {
        val query = "מסורה"
        val screens = GlobalSearchIndex(catalog).find(query, setOf(GlobalSearchKind.SCREEN))
        val verses = search.findPesukim(query) { _, visit -> visit(listOf(Pasuk(1, 3, query, emptyList()))) }.hits
        val delivery = temp.index(listOf(Note(1, 3, 1, query)))
        val notes = search.findPerushim(query, source(delivery = delivery) { id, visit ->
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

    @Test
    fun `ranks phrase then words then prefix then fuzzy and clamps the budget`() = runBlocking {
        val results = search.findPesukim(TIER_QUERY, 4) { _, visit ->
            visit(listOf(
                Pasuk(1, 1, "בראשית חשיכתה", emptyList()),
                Pasuk(1, 2, "חשיכה היתה בראשית", emptyList()),
                Pasuk(1, 3, "בראשיתוח חשכה", emptyList()),
                Pasuk(1, 4, TIER_QUERY, emptyList()),
            ))
        }
        assertEquals(listOf(4, 2, 1, 3).map { reader(1, it) }, results.hits.map { it.route })
        assertEquals(listOf(reader(1, 4)), search.findPesukim(TIER_QUERY, 0) { _, _ ->
            error("should reuse the on-disk index")
        }.hits.map { it.route })
    }

    private companion object {
        const val TIER_QUERY = "בראשית חשיכה"
    }
}

internal class DeliveredNotesSearchIndexTest {
    @get:Rule val temp = TemporaryFolder()
    private val cache by lazy { File(temp.root, CACHE_NAME) }
    private val marker by lazy { File(temp.root, MARKER_NAME) }
    private val search by lazy { createSearch(temp) }

    @Test
    fun `fat notes use BM25 within generation and slim replaces a fat delivery`() = runBlocking {
        val fat = temp.index(listOf(Note(1, 1, 1, "אור היום והלילה"), Note(1, 2, 1, OR)), slim = false)
        val fatSource = source(delivery = fat) { _, _ -> error("Fat layout should not consult note blobs") }
        assertEquals(listOf(reader(1, 2), reader(1, 1)), search.findPerushim(OR, fatSource).hits.map { it.route })
        val slim = temp.index(listOf(Note(1, 3, 1, OR)))
        val slimSource = source(delivery = slim) { _, visit -> visit(PerushNoteRecord(1, 3, 0, "אור חדש")) }
        assertEquals("אור חדש", search.findPerushim(OR, slimSource).hits.single().subtitle)
    }

    @Test
    fun `restores a previously validated fat delivery after cache eviction`() = runBlocking {
        val fat = temp.index(listOf(Note(1, 1, 1, OR)), slim = false)
        var opens = 0
        val delivery = DeliveredSearchIndex(fat.size) { fat.open().also { opens++ } }
        val installed = source(delivery = delivery) { _, _ -> error("Fat layout should not consult note blobs") }
        repeat(3) { assertEquals(listOf(reader(1, 1)), search.findPerushim(OR, installed).hits.map { it.route }) }
        assertEquals(2, opens)
        assertEquals("$FINGERPRINT|${fat.size}", marker.readText())
        assertTrue(cache.delete())
        assertEquals(reader(1, 1), search.findPerushim(OR, installed).hits.single().route)
        assertEquals(3, opens)
    }

    @Test
    fun `rejects wrong generation once and allows a verse query during commentary staging`() = runBlocking {
        val rejected = temp.index(listOf(Note(1, 1, 1, OR)), fingerprint = "different")
        val started = CountDownLatch(1)
        val release = CountDownLatch(1)
        var opens = 0
        val delivery = DeliveredSearchIndex(rejected.size) {
            opens++
            started.countDown()
            check(release.await(10, TimeUnit.SECONDS))
            rejected.open()
        }
        val installed = source(delivery = delivery) { _, _ -> error("Wrong generation reaches note blobs") }
        val pending = async(Dispatchers.IO) { search.findPerushim(OR, installed) }
        try {
            assertTrue(started.await(10, TimeUnit.SECONDS))
            assertEquals(1, search.findPesukim(OR) { _, visit ->
                visit(listOf(Pasuk(1, 1, OR, emptyList())))
            }.hits.size)
        } finally {
            release.countDown()
        }
        assertNotNull(pending.await().status)
        assertTrue(cache.delete())
        assertNotNull(search.findPerushim(OR, installed).status)
        assertEquals(1, opens)
        assertEquals("$FINGERPRINT|${delivery.size}", File(marker.path + ".rejected").readText())
    }
}

private data class Note(val perek: Int, val pasuk: Int, val perush: Int, val body: String)

private fun TemporaryFolder.index(
    notes: List<Note>,
    slim: Boolean = true,
    fingerprint: String = FINGERPRINT,
): DeliveredSearchIndex {
    val file = newFile()
    JdbcSearchDatabase.open(file, false).use { db ->
        db.execute("CREATE TABLE search_metadata (name TEXT, fingerprint TEXT)")
        db.execute("INSERT INTO search_metadata VALUES ('notes', ?)", fingerprint)
        val column = if (slim) "NoteIdx INTEGER" else "Text TEXT"
        db.execute(
            "CREATE TABLE notes_documents (rowid INTEGER PRIMARY KEY, PerekId INTEGER, PasukNum INTEGER, " +
                "PerushId INTEGER, SeferId INTEGER, $column)",
        )
        db.execute("CREATE VIRTUAL TABLE notes USING fts5(Text, content='notes_documents', content_rowid='rowid')")
        db.execute("CREATE VIRTUAL TABLE notes_vocab USING fts5vocab(notes, 'row')")
        for ((i, note) in notes.withIndex()) {
            val id = (i + 1).toString()
            db.execute("INSERT INTO notes_documents VALUES (?, ?, ?, ?, 1, ?)", id, note.perek.toString(),
                note.pasuk.toString(), note.perush.toString(), if (slim) "0" else note.body)
            db.execute("INSERT INTO notes(rowid, Text) VALUES (?, ?)", id, note.body)
        }
    }
    return DeliveredSearchIndex(file.length(), file::inputStream)
}

private const val BERESHIT = "בראשית"
private const val OR = "אור"
private const val CACHE_NAME = "hebrew-search.sqlite"
private const val MARKER_NAME = "$CACHE_NAME.delivered-fat"
private const val FINGERPRINT = "v4:123:n2"

private val catalog = PerekCatalog(
    mapOf(
        2 to CatalogPerek(2, 1, BERESHIT, 2, null, "", 25),
        1 to CatalogPerek(1, 1, BERESHIT, 1, null, "", 31),
    ),
)

private fun createSearch(temp: TemporaryFolder) = GlobalContentSearch(
    catalog, File(temp.root, CACHE_NAME), File(temp.root, MARKER_NAME), JdbcSearchDatabase, "variant-1",
)

private fun source(
    availability: PerushimNotesAvailability = PerushimNotesAvailability.AVAILABLE,
    delivery: DeliveredSearchIndex? = null,
    chapters: (Int, (PerushNoteRecord) -> Unit) -> Unit,
) = CommentarySearchSource(
    { availability }, { FINGERPRINT }, { delivery },
    { listOf(Perush(2, "מאוחר", 8), Perush(1, "רשי", 2)) }, chapters,
) { it.removePrefix("<b>").removeSuffix("</b>") }

private fun reader(perekId: Int, pasuk: Int) =
    ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.SEARCH, perekId, pasuk)
