package com.tanah.daily929.dev.network

import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Test

private const val SEARCH_TIMEOUT_MILLIS = 8_000

/** Contract-document and response-model coverage of the remote search operations. */
internal class SearchGraphQLOperationsTest {
    @Test
    fun `search documents match the reference selections`() {
        val expectedArticles = """
            query SearchArticles(${'$'}phrase: String!, ${'$'}limit: Int, ${'$'}offset: Int, ${'$'}authorId: Int) {
            searchArticles(phrase: ${'$'}phrase, limit: ${'$'}limit, offset: ${'$'}offset, authorId: ${'$'}authorId) {
            total hits { articleId name authorName authorId perekId source abstract excerpt score
            readingMetric { wordCount estimatedSeconds wordsPerMinute calcVersion sourceHash } } } }
        """
        assertEquals(normalize(expectedArticles), normalize(SearchArticlesOperation.QUERY))

        val expectedTanahpedia = """
            query SearchTanahpediaEntries(${'$'}phrase: String!, ${'$'}limit: Int, ${'$'}categories: [String!]) {
            searchTanahpediaEntries(phrase: ${'$'}phrase, limit: ${'$'}limit, categories: ${'$'}categories) {
            id uniqueName title excerpt score } }
        """
        assertEquals(normalize(expectedTanahpedia), normalize(SearchTanahpediaEntriesOperation.QUERY))
    }

    @Test
    fun `article response decoding preserves excerpt score and full body metric`() {
        val payload = """
            {"searchArticles":{"total":1,"hits":[{"articleId":594,"name":"article","authorName":"author",
            "authorId":7,"perekId":1,"source":"בראשית א","abstract":"abstract","excerpt":"safe <b>hit</b>",
            "score":0.75,"readingMetric":{"wordCount":361,"estimatedSeconds":99,"wordsPerMinute":220,
            "calcVersion":2,"sourceHash":"abc"}}]}}
        """

        val decoded = Json.decodeFromString(SearchArticlesOperation.ResponseData.serializer(), payload)
        val hit = requireNotNull(decoded.searchArticles?.hits?.first())

        assertEquals(594, hit.articleId)
        assertEquals("safe <b>hit</b>", hit.excerpt)
        assertEquals(0.75, hit.score, 0.0001)
        assertEquals(99, hit.readingMetric?.estimatedSeconds)
        assertEquals("abc", hit.readingMetric?.sourceHash)
    }

    @Test
    fun `tanahpedia response decoding preserves the canonical slug`() {
        val payload = """
            {"searchTanahpediaEntries":[{"id":"42","uniqueName":"canonical-slug","title":"title",
            "excerpt":"excerpt","score":17}]}
        """

        val decoded = Json.decodeFromString(SearchTanahpediaEntriesOperation.ResponseData.serializer(), payload)
        val hit = requireNotNull(decoded.searchTanahpediaEntries?.first())

        assertEquals("canonical-slug", hit.uniqueName)
        assertEquals(17, hit.score)
    }

    @Test
    fun `operations carry the reference search variables`() {
        val articles = SearchArticlesOperation("בראשית", 25)
        val tanahpedia = SearchTanahpediaEntriesOperation("אברהם", 15)

        assertEquals("בראשית", articles.variables.phrase)
        assertEquals(25, articles.variables.limit)
        assertEquals(0, articles.variables.offset)
        assertEquals(null, articles.variables.authorId)
        assertEquals("אברהם", tanahpedia.variables.phrase)
        assertEquals(15, tanahpedia.variables.limit)
        assertEquals("SearchArticles", articles.operationName)
        assertEquals("SearchTanahpediaEntries", tanahpedia.operationName)
        assertEquals(SEARCH_TIMEOUT_MILLIS, articles.timeoutMillis)
        assertEquals(SEARCH_TIMEOUT_MILLIS, tanahpedia.timeoutMillis)
    }

    private fun normalize(query: String): String = query.trim().replace(Regex("\\s+"), " ")
}
