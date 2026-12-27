package com.tanah.daily929.dev.shell.search

import com.tanah.daily929.dev.catalog.CatalogPerek
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.reader.data.Pasuk
import java.io.File
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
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
}
