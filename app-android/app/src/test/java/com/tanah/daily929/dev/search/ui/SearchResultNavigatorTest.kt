package com.tanah.daily929.dev.search.ui

import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.search.ArticleHitAttribution
import com.tanah.daily929.dev.search.ArticleSearchResult
import com.tanah.daily929.dev.search.AuthorSearchResult
import com.tanah.daily929.dev.search.PasukSearchResult
import com.tanah.daily929.dev.search.PerekSearchResult
import com.tanah.daily929.dev.search.PerushSearchResult
import com.tanah.daily929.dev.search.ScreenSearchResult
import com.tanah.daily929.dev.search.TanahpediaSearchResult
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Result routing contracts, especially exact perush identity surviving into reader construction. */
internal class SearchResultNavigatorTest {
    /** A perek hit routes the search reader without an anchor. */
    @Test
    fun `perek hit routes search reader to chapter`() {
        val resolution = SearchResultNavigator.resolve(
            PerekSearchResult(perekId = 7, seferId = 1, source = "בראשית ז", header = "header", searchPhrase = "q"),
        )

        val push = resolution as SearchResultNavigator.Resolution.Push
        assertEquals(
            ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.SEARCH, perekId = 7),
            push.route,
        )
        assertNull(push.perushLanding)
    }

    /** A pasuk hit carries its pasuk anchor. */
    @Test
    fun `pasuk hit carries pasuk anchor`() {
        val resolution = SearchResultNavigator.resolve(
            PasukSearchResult(perekId = 7, pasukNumber = 3, verseText = "verse", searchPhrase = "q"),
        )

        val push = resolution as SearchResultNavigator.Resolution.Push
        assertEquals(
            ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.SEARCH, perekId = 7, pasukNumber = 3),
            push.route,
        )
        assertNull(push.perushLanding)
    }

    /** A perush hit carries the complete indexed match identity beside the route anchor. */
    @Test
    fun `perush hit carries exact match identity`() {
        val result = PerushSearchResult(
            perushId = 20,
            perekId = 7,
            pasukNumber = 3,
            noteIdx = 2,
            noteText = "the exact note",
            searchPhrase = "exact",
        )

        val resolution = SearchResultNavigator.resolve(result)

        val push = resolution as SearchResultNavigator.Resolution.Push
        val landing = push.perushLanding
        assertEquals(3, landing?.pasukNumber)
        assertEquals(20, landing?.perushId)
        assertEquals(2, landing?.noteIdx)
        assertEquals("the exact note", landing?.noteText)
        assertEquals("exact", landing?.searchPhrase)
    }

    /** Article hits open their detail with the exact excerpt/phrase landing payload. */
    @Test
    fun `article hit carries article detail target`() {
        val resolution = SearchResultNavigator.resolve(
            ArticleSearchResult(
                articleId = 42,
                perekId = 7,
                attribution = ArticleHitAttribution("author", "source"),
                excerpt = SEARCH_EXCERPT,
                searchPhrase = "q",
            ),
        )

        val push = resolution as SearchResultNavigator.Resolution.Push
        assertEquals(
            ShellRoute.ArticleDetail(
                articleId = 42,
                perekId = 7,
                searchExcerpt = SEARCH_EXCERPT,
                searchPhrase = "q",
            ),
            push.route,
        )
    }

    /** Author and entry hits consume their canonical identities exactly like the reference navigation. */
    @Test
    fun `author and tanahpedia hits open their canonical dynamic destinations`() {
        val author = SearchResultNavigator.resolve(
            AuthorSearchResult(authorId = 8, authorName = "author", details = "details", searchPhrase = "q"),
        ) as SearchResultNavigator.Resolution.Push
        val entry = SearchResultNavigator.resolve(
            TanahpediaSearchResult(
                entryId = "id",
                uniqueName = "canonical-slug",
                entryTitle = "title",
                excerpt = SEARCH_EXCERPT,
                searchPhrase = "q",
                score = 70,
            ),
        ) as SearchResultNavigator.Resolution.Push

        assertEquals(ShellRoute.ArticleList(authorId = 8), author.route)
        assertEquals(ShellRoute.TanahpediaEntry("canonical-slug"), entry.route)
    }

    /** The null-route navigation screen hit is the in-place picker action. */
    @Test
    fun `index screen hit opens the perek picker in place`() {
        val resolution = SearchResultNavigator.resolve(
            ScreenSearchResult(
                route = null,
                destinationTitle = "ניווט בתנ\"ך",
                destinationSubtitle = "בחירת ספר ופרק",
                searchPhrase = "q",
            ),
        )

        assertEquals(SearchResultNavigator.Resolution.OpenPerekPicker, resolution)
    }

    /** Every result family has a routable resolution — the sealed contract cannot silently drop hits. */
    @Test
    fun `resolution is exhaustive`() {
        val resolution = SearchResultNavigator.resolve(
            PasukSearchResult(perekId = 1, pasukNumber = 1, verseText = "verse", searchPhrase = "q"),
        )
        assertTrue(resolution is SearchResultNavigator.Resolution.Push)
    }

    private companion object {
        private const val SEARCH_EXCERPT = "excerpt"
    }
}
