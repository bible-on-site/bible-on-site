package com.tanah.daily929.dev.search

import com.tanah.daily929.dev.search.index.withSearchIndexFixture
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Covers progressive publication against a real scripture index and a gated remote completion. */
internal class SearchProgressivePublicationTest {
    @Test
    fun `scripture publishes before remote completion and stays merged`() = withSearchIndexFixture { fixture ->
        val phrase = "ויאמר"
        fixture.addVerse(1, 1, 1, phrase)
        fixture.writeTanah()
        val engine = fixture.engine()
        val worker = Executors.newSingleThreadExecutor()
        try {
            val article = ArticleSearchResult(1, 1, ArticleHitAttribution("", ""), "", phrase)
            var complete: (() -> Unit)? = null
            val services = PipelineFakeServices(engine).apply {
                articleOutcome = RemoteSearchOutcome.Hits(listOf(article))
                completeArticle = { complete = it }
            }
            val run = worker.submit<List<SearchPublication>> {
                buildList {
                    SearchPipelineCore.run(
                        input = pipelineInput(phrase, setOf(SearchKind.PASUK, SearchKind.ARTICLES)),
                        services = services,
                        isCurrent = { true },
                        isCancelled = { Thread.currentThread().isInterrupted },
                        publish = { publication ->
                            add(publication)
                            if (publication.results.singleOrNull() is PasukSearchResult) {
                                checkNotNull(complete).invoke()
                                complete = null
                            }
                        },
                    )
                }
            }
            val publications = run.get(5, TimeUnit.SECONDS)
            val first = publications.first { it.results.isNotEmpty() }.results.single()
            assertTrue(first is PasukSearchResult)
            assertEquals(setOf(first, article), publications.last().results.toSet())
        } finally {
            worker.shutdownNow()
            engine.close()
        }
    }
}
