package com.tanah.daily929.dev.network

import java.io.IOException
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

internal class SearchArticlesOperationTest {
    @Test
    fun `search sends the phrase and page as GraphQL variables and preserves hit metadata`() {
        val transport = RecordingReaderTransport(listOf(readerJsonResponse("""
            {"data":{"searchArticles":{"total":12,"hits":[
                {"articleId":42,"perekId":7,"name":"אור","authorName":null,"source":"בראשית ז",
                 "excerpt":"אור בגוף המאמר","score":0.75,"semanticScore":0.8,"lexicalScore":0.6,"readingMetric":{
                    "wordCount":360,"estimatedSeconds":120,"wordsPerMinute":180,
                    "calcVersion":1,"sourceHash":"abc"
                 }}
            ]}}}
        """)))
        val service = ReaderGraphQLService(GraphQLOperationClient(READER_TEST_ENDPOINT, transport))
        val page = service.searchArticles(PHRASE, LIMIT, OFFSET)
        val request = GraphQLJson.format.parseToJsonElement(
            transport.requests.single().body.toString(Charsets.UTF_8),
        ).jsonObject
        val query = request.getValue("query").jsonPrimitive.content
        assertEquals("SearchArticles", request.getValue("operationName").jsonPrimitive.content)
        assertTrue(query.contains("searchArticles(phrase: ${'$'}phrase, limit: ${'$'}limit, offset: ${'$'}offset)"))
        assertTrue(query.contains("readingMetric"))
        assertTrue(query.contains("semanticScore"))
        assertTrue(query.contains("lexicalScore"))
        assertEquals(
            GraphQLJson.format.parseToJsonElement("""{"phrase":"$PHRASE","limit":$LIMIT,"offset":$OFFSET}"""),
            request.getValue("variables"),
        )
        assertEquals(12, page.total)
        val hit = page.hits.single()
        assertEquals(42, hit.articleId)
        assertEquals(7, hit.perekId)
        assertNull(hit.authorName)
        assertEquals("בראשית ז", hit.source)
        assertEquals("אור בגוף המאמר", hit.excerpt)
        assertEquals(0.75, hit.score, 0.0)
        assertEquals(0.8, hit.semanticScore, 0.0)
        assertEquals(0.6, hit.lexicalScore, 0.0)
        assertEquals(120, hit.readingMetric?.estimatedSeconds)
    }

    @Test
    fun `empty search is a successful page`() {
        val service = serviceReturning("""{"data":{"searchArticles":{"total":0,"hits":[]}}}""")
        assertEquals(SearchArticlesOperation.Page(0, emptyList()), service.searchArticles(PHRASE, LIMIT, 0))
    }

    @Test
    fun `graphql errors and malformed pages remain distinct from no hits`() {
        val rejected = serviceReturning("""{"errors":[{"message":"Search unavailable"}]}""")
        val malformed = serviceReturning("""{"data":{"searchArticles":{"total":1,"hits":null}}}""")
        assertThrows(GraphQLOperationException.GraphQLErrors::class.java) {
            rejected.searchArticles(PHRASE, LIMIT, 0)
        }
        assertThrows(GraphQLOperationException.MalformedResponse::class.java) {
            malformed.searchArticles(PHRASE, LIMIT, 0)
        }
    }

    @Test
    fun `offline transport failure reaches the caller unchanged`() {
        val offline = IOException("offline")
        val service = ReaderGraphQLService(GraphQLOperationClient(READER_TEST_ENDPOINT, ApiTransport { throw offline }))
        assertSame(offline, assertThrows(IOException::class.java) { service.searchArticles(PHRASE, LIMIT, 0) })
    }

    private fun serviceReturning(json: String) = ReaderGraphQLService(
        GraphQLOperationClient(READER_TEST_ENDPOINT, RecordingReaderTransport(listOf(readerJsonResponse(json)))),
    )

    private companion object {
        const val PHRASE = "אור"
        const val LIMIT = 10
        const val OFFSET = 10
    }
}
