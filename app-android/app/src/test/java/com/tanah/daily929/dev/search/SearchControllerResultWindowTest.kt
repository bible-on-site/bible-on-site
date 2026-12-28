package com.tanah.daily929.dev.search

import com.tanah.daily929.dev.preferences.InMemoryPreferenceStore
import com.tanah.daily929.dev.search.index.withSearchIndexFixture
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

internal class SearchControllerResultWindowTest {
    @Test
    fun `collects a bounded ranked result window only when requested`() {
        val controller = resultWindowController()
        controller.search("שלום")
        val firstPage = checkNotNull(controller.latestPublication).results.map { it.title }

        controller.search("שלום", includeResultWindow = true)
        val pooled = checkNotNull(controller.latestPublication).results.map { it.title }

        assertEquals(5, firstPage.size)
        assertEquals(50, pooled.size)
        assertEquals(firstPage, pooled.take(firstPage.size))
        assertEquals(5, controller.resultsLimit)
    }

    @Test
    fun `replaces the result window for cancelled and empty searches`() {
        val controller = resultWindowController()
        controller.search("שלום", includeResultWindow = true)
        controller.cancelSearch()
        assertNull(controller.latestPublication)

        controller.search("צירוף שאינו קיים", includeResultWindow = true)
        assertTrue(checkNotNull(controller.latestPublication).results.isEmpty())
    }

    @Test
    fun `generation window keeps exact pasuk matches ahead of newly admitted prefixes`() =
        withSearchIndexFixture { fixture ->
            val phrase = "בראשית"
            (1..8).forEach { fixture.addVerse(it, 1, it, "${phrase}ה") }
            (9..20).forEach { fixture.addVerse(it, 1, it, phrase) }
            fixture.writeTanah()
            val engine = fixture.engine()
            try {
                val services = object : SearchServices by PipelineFakeServices() {
                    override val indexEngine = engine
                }
                val controller = SearchController(
                    worker = { it.run() },
                    servicesFactory = { services },
                    history = GlobalSearchHistory(InMemoryPreferenceStore()),
                ).apply {
                    sorting = SearchSort.GENERATION
                    SearchKind.entries.forEach { filters.setKindEnabled(it, it == SearchKind.PASUK) }
                }
                controller.search(phrase)
                val firstPage = checkNotNull(controller.latestPublication).results.filterIsInstance<PasukSearchResult>()
                assertEquals((9..18).toList(), firstPage.map { it.pasukNumber })

                controller.search(phrase, includeResultWindow = true)
                val pooled = checkNotNull(controller.latestPublication).results.filterIsInstance<PasukSearchResult>()
                assertEquals((9..20).toList() + (1..8).toList(), pooled.map { it.pasukNumber })
            } finally {
                engine.close()
            }
        }
}

private fun resultWindowController(): SearchController {
    val services = PipelineFakeServices().apply {
        authors = (1..60).map { SearchAuthorRow(it, "שלום $it", "", null) }
    }
    return SearchController(
        worker = { it.run() },
        servicesFactory = { services },
        history = GlobalSearchHistory(InMemoryPreferenceStore()),
    ).apply {
        resultsLimit = 5
        SearchKind.entries.forEach { filters.setKindEnabled(it, it == SearchKind.AUTHOR) }
    }
}
