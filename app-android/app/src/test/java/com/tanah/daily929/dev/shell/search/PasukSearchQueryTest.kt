package com.tanah.daily929.dev.shell.search

import com.tanah.daily929.dev.catalog.CatalogPerek
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.reader.data.Pasuk
import java.io.File
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

internal class PasukSearchQueryTest {
    @get:Rule val temp = TemporaryFolder()
    private val catalog = PerekCatalog(mapOf(1 to CatalogPerek(1, 1, "בראשית", 1, null, "", 31)))
    private val search by lazy {
        GlobalContentSearch(catalog, File(temp.root, "index.sqlite"), File(temp.root, "marker"),
            JdbcSearchDatabase, "variant-1")
    }

    @Test
    fun `matches a full Pasuk quote longer than the fallback tier limit`() = runBlocking {
        val quote = "ויעש אלהים את שני המארת הגדלים את המאור הגדל לממשלת היום " +
            "ואת המאור הקטן לממשלת הלילה ואת הכוכבים"
        val results = search.findPesukim(quote) { _, visit ->
            visit(listOf(Pasuk(1, 16, quote, emptyList())))
        }
        assertEquals(ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.SEARCH, 1, 16), results.hits.single().route)
        assertEquals(emptyList<GlobalSearchHit>(), search.findPesukim(quote.reversed()) { _, _ ->
            error("Verses were already indexed")
        }.hits)
    }

    @Test
    fun `finds a transposed token even when its correction starts with another query term`() = runBlocking {
        val results = search.findPesukim("ברא בראשתי") { _, visit ->
            visit(listOf(Pasuk(1, 1, "בראשית ברא אלהים את השמים ואת הארץ", emptyList())))
        }
        assertEquals("בראשית א א", results.hits.single().title)
    }

    @Test
    fun `probes one extra FTS hit and requeries only through the expanded page`() = runBlocking {
        val query = "אור"
        val first = LocalSearchPage(LOCAL_SEARCH_PAGE_SIZE)
        val firstHits = search.findPesukim(query, first.contentLimit) { _, visit ->
            visit((1..20).map { Pasuk(1, it, query, emptyList()) })
        }.hits
        assertEquals(11, firstHits.size)
        assertEquals(10, visibleGlobalSearchHits(firstHits, emptyList(), first.visibleLimit).size)

        val second = LocalSearchPage(checkNotNull(first.nextLimit(firstHits.size)))
        assertEquals(21, second.contentLimit)
        val secondHits = search.findPesukim(query, second.contentLimit) { _, _ ->
            error("Load more should reuse the verse index")
        }.hits
        assertEquals(20, visibleGlobalSearchHits(secondHits, emptyList(), second.visibleLimit).size)
        assertNull(second.nextLimit(secondHits.size))
    }

    @Test
    fun `clamps local pages and offers no expansion for empty or capped results`() {
        val smallest = LocalSearchPage(0)
        assertEquals(1, smallest.visibleLimit)
        assertEquals(2, smallest.contentLimit)
        assertNull(smallest.nextLimit(0))

        val nearlyFull = LocalSearchPage(MAX_LOCAL_SEARCH_RESULTS - 1)
        assertEquals(MAX_LOCAL_SEARCH_RESULTS, nearlyFull.nextLimit(MAX_LOCAL_SEARCH_RESULTS))
        val full = LocalSearchPage(MAX_LOCAL_SEARCH_RESULTS + 1)
        assertEquals(MAX_LOCAL_SEARCH_RESULTS, full.visibleLimit)
        assertEquals(MAX_LOCAL_SEARCH_RESULTS, full.contentLimit)
        assertNull(full.nextLimit(MAX_LOCAL_SEARCH_RESULTS + 1))
    }
}
