package com.tanah.daily929.dev.search

import com.tanah.daily929.dev.network.ApiHttpRequest
import com.tanah.daily929.dev.network.ApiHttpResponse
import com.tanah.daily929.dev.network.ApiTransport
import com.tanah.daily929.dev.network.GraphQLOperationClient
import com.tanah.daily929.dev.network.HttpRequestCancelledException
import com.tanah.daily929.dev.network.ReaderGraphQLService
import java.net.URI
import java.util.concurrent.Executor
import java.util.concurrent.LinkedBlockingQueue
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

/** High-fidelity remote-search merge coverage through the typed GraphQL boundary and queue contract. */
internal class SearchRemoteServicesTest {
    @Test
    fun `article success maps score excerpt canonical target and full body badge`() {
        val service = articleService(
            status = 200,
            body = """
                {"data":{"searchArticles":{"total":1,"hits":[{"articleId":594,"name":"article","authorName":"author",
                "authorId":7,"perekId":1,"source":"בראשית א","abstract":"abstract","excerpt":"safe excerpt",
                "score":0.75,"readingMetric":{"wordCount":361,"estimatedSeconds":99,"wordsPerMinute":220,
                "calcVersion":2,"sourceHash":"abc"}}]}}}
            """,
        )

        val outcome = runArticle(service)

        val hits = (outcome as RemoteSearchOutcome.Hits).results
        val hit = hits.filterIsInstance<ArticleSearchResult>().single()
        assertEquals(594, hit.articleId)
        assertEquals(1, hit.perekId)
        assertEquals("author", hit.attribution.authorName)
        assertEquals("בראשית א", hit.attribution.source)
        assertEquals("article", hit.title)
        assertEquals(75, hit.score)
        assertNotNull(hit.readingTimeBadge)
        assertEquals("זמן קריאה משוער: 2 דקות", hit.readingTimeBadge)
    }

    @Test
    fun `article zero metric renders no badge`() {
        val service = articleService(
            status = 200,
            body = """
                {"data":{"searchArticles":{"total":1,"hits":[{"articleId":594,"name":"article","authorName":"author",
                "authorId":7,"perekId":1,"source":"source","abstract":null,"excerpt":"excerpt","score":1.0,
                "readingMetric":{"wordCount":0,"estimatedSeconds":0,"wordsPerMinute":220,"calcVersion":2,
                "sourceHash":"abc"}}]}}}
            """,
        )

        val outcome = runArticle(service)

        val hit = (outcome as RemoteSearchOutcome.Hits).results.filterIsInstance<ArticleSearchResult>().single()
        assertNull(hit.readingTimeBadge)
    }

    @Test
    fun `article without a metric and scripture hits render no badge`() {
        val outcome = runArticle(
            articleService(
                status = 200,
                body = """{"data":{"searchArticles":{"hits":[{"articleId":19,"perekId":1,"excerpt":"excerpt"}]}}}""",
            ),
        )
        val article = (outcome as RemoteSearchOutcome.Hits).results.single()
        assertNull(article.readingTimeBadge)
        assertNull(PasukSearchResult(1, 1, "verse", "phrase").readingTimeBadge)
    }

    @Test
    fun `article failures degrade to their exact availability copy`() {
        val httpFailure = runArticle(articleService(status = 500, body = "server error"))
        assertEquals(
            SearchRemoteServices.ARTICLES_FAILURE_MESSAGE,
            (httpFailure as RemoteSearchOutcome.Unavailable).message,
        )

        val nullData = runArticle(
            articleService(status = 200, body = """{"data":{"searchArticles":null}}"""),
        )
        assertEquals(
            SearchRemoteServices.ARTICLES_OFFLINE_MESSAGE,
            (nullData as RemoteSearchOutcome.Unavailable).message,
        )

        val noService = runArticle(null)
        assertEquals(
            SearchRemoteServices.ARTICLES_OFFLINE_MESSAGE,
            (noService as RemoteSearchOutcome.Unavailable).message,
        )
    }

    @Test
    fun `caller cancellation returns no remote outcome even when a transport fake completes`() {
        val articleOutcome = runArticle(
            articleService(status = 200, body = """{"data":{"searchArticles":{"total":0,"hits":[]}}}"""),
            isCancelled = true,
        )
        assertNull(articleOutcome)

        val abortingTransport = ApiTransport { _: ApiHttpRequest -> throw HttpRequestCancelledException() }
        val abortedOutcome = runArticle(
            ReaderGraphQLService(
                GraphQLOperationClient(URI.create("https://api.example.test/graphql"), abortingTransport),
            ),
        )
        assertNull(abortedOutcome)

        val tanahpediaOutcome = runTanahpedia(
            TanahpediaSearchExecutor { _, _, _ -> emptyList() },
            isCancelled = true,
        )
        assertNull(tanahpediaOutcome)
    }

    @Test
    fun `tanahpedia success and failure map through the executor seam`() {
        val success = runTanahpedia(
            TanahpediaSearchExecutor { phrase, limit, _ ->
                assertEquals("אברהם", phrase)
                assertEquals(10, limit)
                listOf(
                    com.tanah.daily929.dev.network.SearchTanahpediaEntriesOperation.Hit(
                        id = "42",
                        uniqueName = "canonical-slug",
                        title = "title",
                        excerpt = "excerpt",
                        score = 17,
                    ),
                )
            },
        )
        val hit = (success as RemoteSearchOutcome.Hits).results.filterIsInstance<TanahpediaSearchResult>().single()
        assertEquals("canonical-slug", hit.uniqueName)
        assertEquals(17, hit.score)

        val failure = runTanahpedia(
            TanahpediaSearchExecutor { _, _, _ -> throw java.io.IOException("offline") },
        )
        assertEquals(
            SearchRemoteServices.TANAHPEDIA_FAILURE_MESSAGE,
            (failure as RemoteSearchOutcome.Unavailable).message,
        )
    }

    private fun runArticle(service: ReaderGraphQLService?, isCancelled: Boolean = false): RemoteSearchOutcome? {
        val completions = LinkedBlockingQueue<SearchRemoteMerge>()
        SearchRemoteServices.startArticleSearch(
            service = service,
            request = SearchRemoteRequest("שלום", 10, DIRECT_EXECUTOR, completions) { isCancelled },
        )
        return completions.take().outcome()
    }

    private fun runTanahpedia(executor: TanahpediaSearchExecutor?, isCancelled: Boolean = false): RemoteSearchOutcome? {
        val completions = LinkedBlockingQueue<SearchRemoteMerge>()
        SearchRemoteServices.startTanahpediaSearch(
            executor = executor,
            request = SearchRemoteRequest("אברהם", 10, DIRECT_EXECUTOR, completions) { isCancelled },
        )
        return completions.take().outcome()
    }

    private fun articleService(status: Int, body: String): ReaderGraphQLService {
        val transport = ApiTransport { _: ApiHttpRequest ->
            ApiHttpResponse(status, body.toByteArray(Charsets.UTF_8))
        }
        return ReaderGraphQLService(
            GraphQLOperationClient(URI.create("https://api.example.test/graphql"), transport),
        )
    }

    private companion object {
        private val DIRECT_EXECUTOR = Executor { command -> command.run() }
    }
}
