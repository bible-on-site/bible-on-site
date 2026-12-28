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

/** Transport-contract coverage of the typed article-content search operation. */
internal class SearchArticlesOperationTest {
    @Test
    fun `search sends the reference paging variables and preserves hit metadata`() {
        val transport = RecordingReaderTransport(listOf(readerJsonResponse("""
            {"data":{"searchArticles":{"total":12,"hits":[
                {"articleId":42,"perekId":7,"name":"אור","authorName":null,"authorId":21,
                 "source":"בראשית ז","abstract":"תקציר","excerpt":"אור בגוף המאמר","score":0.75,
                 "readingMetric":{
                    "wordCount":360,"estimatedSeconds":120,"wordsPerMinute":180,
                    "calcVersion":1,"sourceHash":"abc"
                 }}
            ]}}}
        """)))
        val service = ReaderGraphQLService(GraphQLOperationClient(READER_TEST_ENDPOINT, transport))

        val page = checkNotNull(service.searchArticles(PHRASE, LIMIT, OFFSET))

        val request = GraphQLJson.format.parseToJsonElement(
            transport.requests.single().body.toString(Charsets.UTF_8),
        ).jsonObject
        val query = request.getValue("query").jsonPrimitive.content
        assertEquals("SearchArticles", request.getValue("operationName").jsonPrimitive.content)
        assertTrue(
            query.contains(
                "searchArticles(phrase: ${'$'}phrase, limit: ${'$'}limit, " +
                    "offset: ${'$'}offset, authorId: ${'$'}authorId)",
            ),
        )
        assertTrue(query.contains("abstract"))
        assertTrue(query.contains("readingMetric"))
        assertEquals(
            GraphQLJson.format.parseToJsonElement("""{"phrase":"$PHRASE","limit":$LIMIT,"offset":$OFFSET}"""),
            request.getValue("variables"),
        )
        assertEquals(12, page.total)
        val hit = checkNotNull(page.hits).single()
        assertEquals(42, hit.articleId)
        assertEquals(7, hit.perekId)
        assertEquals(21, hit.authorId)
        assertNull(hit.authorName)
        assertEquals("בראשית ז", hit.source)
        assertEquals("תקציר", hit.abstract)
        assertEquals("אור בגוף המאמר", hit.excerpt)
        assertEquals(0.75, hit.score, 0.0)
        assertEquals(120, hit.readingMetric?.estimatedSeconds)
    }

    @Test
    fun `author scope travels as a nullable GraphQL variable`() {
        val response = readerJsonResponse("""{"data":{"searchArticles":{"total":0,"hits":[]}}}""")
        val transport = RecordingReaderTransport(listOf(response, response))
        val service = ReaderGraphQLService(GraphQLOperationClient(READER_TEST_ENDPOINT, transport))

        service.searchArticles(PHRASE, LIMIT)
        service.searchArticles(PHRASE, LIMIT, authorId = AUTHOR_ID)

        val variables = transport.requests.map {
            GraphQLJson.format.parseToJsonElement(it.body.toString(Charsets.UTF_8))
                .jsonObject.getValue("variables").jsonObject
        }
        assertNull(variables[0]["authorId"])
        assertEquals(AUTHOR_ID, variables[1].getValue("authorId").jsonPrimitive.content.toInt())
    }

    @Test
    fun `empty search and missing hit array follow the reference empty-page semantics`() {
        val empty = serviceReturning("""{"data":{"searchArticles":{"total":0,"hits":[]}}}""")
        assertEquals(SearchArticlesOperation.Page(0, emptyList()), empty.searchArticles(PHRASE, LIMIT))

        val missingHits = serviceReturning("""{"data":{"searchArticles":{"total":1,"hits":null}}}""")
        val page = checkNotNull(missingHits.searchArticles(PHRASE, LIMIT))
        assertEquals(1, page.total)
        assertNull(page.hits)
    }

    @Test
    fun `graphql errors stay distinct while a missing data envelope degrades to null`() {
        val rejected = serviceReturning("""{"errors":[{"message":"Search unavailable"}]}""")
        assertThrows(GraphQLOperationException.GraphQLErrors::class.java) {
            rejected.searchArticles(PHRASE, LIMIT)
        }

        assertNull(serviceReturning("""{"data":{"searchArticles":null}}""").searchArticles(PHRASE, LIMIT))
    }

    @Test
    fun `offline transport failure reaches the caller unchanged`() {
        val offline = IOException("offline")
        val service = ReaderGraphQLService(GraphQLOperationClient(READER_TEST_ENDPOINT, ApiTransport { throw offline }))
        assertSame(offline, assertThrows(IOException::class.java) { service.searchArticles(PHRASE, LIMIT) })
    }

    private fun serviceReturning(json: String) = ReaderGraphQLService(
        GraphQLOperationClient(READER_TEST_ENDPOINT, RecordingReaderTransport(listOf(readerJsonResponse(json)))),
    )

    private companion object {
        const val PHRASE = "אור"
        const val LIMIT = 10
        const val OFFSET = 10
        const val AUTHOR_ID = 21
    }
}
