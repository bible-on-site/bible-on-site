package com.tanah.daily929.dev.shell.search

import com.tanah.daily929.dev.catalog.CatalogPerek
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.network.GetStarterOperation
import com.tanah.daily929.dev.network.ReaderAuthor
import com.tanah.daily929.dev.shell.discoveryStateKey
import com.tanah.daily929.dev.tanahpedia.PediaSearchHit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

internal class GlobalSearchKindsTest {
    private val starter = GetStarterOperation.StarterSnapshot(
        revision = null,
        authors = listOf(ReaderAuthor(17, 1, "לימוד עיוני", "הרב עוזיאל")),
        articles = listOf(GetStarterOperation.StarterArticle(23, 1, 17, "<b>אור</b>", "פתח ללימוד", 0)),
        perekArticlesCounters = emptyList(),
        articleHebrewDateOverrides = emptyList(),
        perekIllustrations = emptyList(),
    )
    private val catalog = PerekCatalog(mapOf(1 to CatalogPerek(1, 1, "בראשית", 1, null, "יום לימוד", 24)))
    private val index = GlobalSearchIndex(catalog, starter) { it.removePrefix("<b>").removeSuffix("</b>") }

    @Test
    fun `filters each kind with all enabled by default`() {
        val remote = listOf(PediaSearchHit("1", "study", STUDY, null, 1)).toGlobalSearchHits()
        val reader = ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.SEARCH, 1, 1)
        val content = listOf(GlobalSearchKind.PASUK, GlobalSearchKind.PERUSH).map {
            GlobalSearchHit(STUDY, "", reader, kind = it)
        }
        val local = index.find(STUDY) + content
        val all = GlobalSearchKind.entries.toSet()
        assertEquals(all, visibleGlobalSearchHits(local, remote, 50).map { it.kind }.toSet())
        all.forEach { kind ->
            val selected = setOf(kind)
            val filtered = visibleGlobalSearchHits(index.find(STUDY, selected) + content, remote, 50, selected)
            assertEquals(selected, filtered.map { it.kind }.toSet())
        }
        assertTrue(visibleGlobalSearchHits(local, remote, 50, emptySet()).isEmpty())
        assertTrue(index.find(" ", setOf(GlobalSearchKind.AUTHOR)).isEmpty())
    }

    @Test
    fun `maps normalized author and article metadata to their exact destinations`() {
        val author = index.find("  הָרַב עוזיאל ", setOf(GlobalSearchKind.AUTHOR)).single()
        assertEquals(ShellRoute.ArticleList(authorId = 17), author.route)
        assertEquals("לימוד עיוני", author.subtitle)

        val articles = setOf(GlobalSearchKind.ARTICLE)
        assertEquals("פתח ללימוד", index.find("פתח", articles).single().title)
        assertEquals("הרב עוזיאל", index.find("עוזיאל", articles).single().subtitle)
        assertEquals(
            ShellRoute.ArticleDetail(articleId = 23, perekId = 1, searchPhrase = "אוֹר"),
            index.find("  אוֹר  ", articles).single().route,
        )
        assertTrue(index.find("b", articles).isEmpty())
        assertTrue(GlobalSearchIndex(catalog).find("עוזיאל", articles).isEmpty())
    }

    @Test
    fun `maps only valid Tanahpedia slugs and keeps excerpts`() {
        val hits = listOf(
            PediaSearchHit("1", "abraham", "אברהם", "אב האומה", 1),
            PediaSearchHit("2", "../bad", "לא תקין", null, 1),
        ).toGlobalSearchHits()
        assertEquals(
            listOf(GlobalSearchHit("אברהם", "אב האומה", ShellRoute.TanahpediaEntry("abraham"))),
            hits,
        )
    }

    @Test
    fun `keys discovery state by screen and stack depth`() {
        val authors = ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.AUTHORS)
        assertNotEquals(authors.discoveryStateKey(2), ShellRoute.HomeSearch.discoveryStateKey(2))
        assertNotEquals(authors.discoveryStateKey(2), authors.discoveryStateKey(3))
        assertNull(ShellRoute.Home.discoveryStateKey(1))
    }

    private companion object {
        const val STUDY = "לימוד"
    }
}
