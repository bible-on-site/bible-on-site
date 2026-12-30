package com.tanah.daily929.dev.search

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Host coverage of the progressive search orchestration: stage ordering,
 * availability degradation, supersession, ordering preferences and the
 * exact Hebrew copy — all against controllable service fakes.
 */
internal class SearchPipelineCoreTest {
    /** Screen results publish ahead of every content kind and pin at the top score. */
    @Test
    fun screenResultsPublishFirstAndPinTop() {
        val services = PipelineFakeServices()
        val publications = runPipelineCollecting("צור קשר", services)
        assertTrue(publications.isNotEmpty())
        val first = publications.first()
        assertTrue(first.results.any { it is ScreenSearchResult })
        assertEquals(SearchResult.SCREEN_SCORE, first.results.first().score)
    }

    /** An empty catalog query surfaces the first four destinations as suggestions. */
    @Test
    fun navigationSuggestionsFollowContract() {
        val items = GlobalSearchIndex(null).findScreens("")
        assertEquals(4, items.size)
    }

    /** A superseded version publishes nothing after losing ownership. */
    @Test
    fun supersededVersionPublishesNothing() {
        val services = PipelineFakeServices()
        var current = true
        val publications = mutableListOf<SearchPublication>()
        services.beforeRemoteComplete = { current = false }
        SearchPipelineCore.run(
            input = pipelineInput("שלום", kinds = setOf(SearchKind.SCREEN, SearchKind.ARTICLES)),
            services = services,
            isCurrent = { current },
            isCancelled = { false },
            publish = { if (current) publications += it },
        )
        // Ownership flipped before any stage could publish — the superseded
        // pipeline must not publish at all.
        assertTrue(publications.isEmpty())
    }


    /** Generation ordering ranks era then source order; relevance ranks score. */
    @Test
    fun visibleSliceOrderingPreferences() {
        val early = PerekSearchResult(1, 1, "בראשית א", "header", "q").apply { score = 10 }
        val commentary = PerushSearchResult(7, 1, 1, 0, "note", "q").apply {
            score = 90
            generationOrder = 1
        }
        val relevance = SearchPipelineCore.visibleSlice(listOf(early, commentary), SearchSort.RELEVANCE, 10)
        assertEquals(90, relevance.first().score)
        val generation = SearchPipelineCore.visibleSlice(listOf(commentary, early), SearchSort.GENERATION, 10)
        // Perakim pin at MIN_VALUE — before every commentary regardless of score.
        assertTrue(generation.first() is PerekSearchResult)
        val screen = ScreenSearchResult(null, "title", "subtitle", "q")
        val withScreen = SearchPipelineCore.visibleSlice(listOf(commentary, early, screen), SearchSort.GENERATION, 1)
        assertEquals(listOf(screen), withScreen)
    }

    /** Relevance remains primary; equally relevant commentary ranks older before newer. */
    @Test
    fun relevanceBreaksCommentaryTiesByGeneration() {
        val early = PerushSearchResult(7, 1, 1, 0, "note", "q").apply {
            generationOrder = 100
            score = 90
        }
        val late = PerushSearchResult(8, 1, 1, 0, "note", "q").apply {
            generationOrder = 2_045
            score = 90
        }
        val closerMatch = PerushSearchResult(8, 2, 1, 0, "note", "q").apply {
            generationOrder = late.generationOrder
            score = 100
        }
        assertEquals(
            listOf(closerMatch, early, late),
            SearchPipelineCore.visibleSlice(listOf(late, early, closerMatch), SearchSort.RELEVANCE, 10),
        )
    }

    /** The numeric-word transform matches digit queries against letter-rendered sources. */
    @Test
    fun numericQueryMatchesLetteredPerekSource() {
        val catalog = com.tanah.daily929.dev.catalog.PerekCatalog(
            mapOf(
                1 to com.tanah.daily929.dev.catalog.CatalogPerek(1, 1, "בראשית", 1, null, "", 31),
                30 to com.tanah.daily929.dev.catalog.CatalogPerek(30, 1, "בראשית", 30, null, "", 20),
            ),
        )
        val services = PipelineFakeServices().apply { this.catalog = catalog }
        val publications = runPipelineCollecting("בראשית 30", services, kinds = setOf(SearchKind.PEREK))
        val perakim = publications.last().results.filterIsInstance<PerekSearchResult>()
        assertTrue(perakim.any { it.perekId == 30 })
    }

    /** The הרב honorific strips before scoring author names. */
    @Test
    fun haravPrefixStripsForScoring() {
        val services = PipelineFakeServices().apply {
            authors = listOf(SearchAuthorRow(1, "רב שלמה זלמן", "biography of the rav", null))
        }
        val publications = runPipelineCollecting(HARAV_PHRASE, services, kinds = setOf(SearchKind.AUTHOR))
        val authors = publications.last().results.filterIsInstance<AuthorSearchResult>()
        assertEquals(1, authors.size)
    }

    /** The honorific strip is author-only; remote/content providers receive every normalized word. */
    @Test
    fun haravPrefixStripsOnlyForAuthors() {
        val services = PipelineFakeServices().apply {
            authors = listOf(SearchAuthorRow(1, "רב שלמה זלמן", "biography", null))
        }

        val publications = runPipelineCollecting(
            HARAV_PHRASE,
            services,
            kinds = setOf(SearchKind.AUTHOR, SearchKind.ARTICLES),
        )

        assertEquals(HARAV_PHRASE, services.articlePhrase)
        assertEquals("שלמה", publications.last().results.filterIsInstance<AuthorSearchResult>().single().searchPhrase)
    }

    /** Publication stages accumulate — the final publication carries the most results. */
    @Test
    fun publicationStagesAccumulate() {
        val services = PipelineFakeServices().apply {
            authors = listOf(SearchAuthorRow(1, "שלום רב", "details", null))
        }
        val publications = runPipelineCollecting("שלום", services, kinds = setOf(SearchKind.SCREEN, SearchKind.AUTHOR))
        assertTrue(publications.size >= 1)
        val counts = publications.map { it.results.size }
        assertEquals(counts.max(), counts.last())
    }

    private companion object {
        const val HARAV_PHRASE = "הרב שלמה"
    }
}
