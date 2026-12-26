package com.tanah.daily929.dev.network

import java.net.URI
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

private const val OPERATION_NAME_KEY = "operationName"
private const val QUERY_KEY = "query"
private const val VARIABLES_KEY = "variables"
private const val CONTEXT_KEY = "context"
private const val ENTRY_NAME = "משה"
private val TEST_ENDPOINT: URI = URI.create("https://api.example.test/")
private const val SEARCH_TIMEOUT_MILLIS = 8_000

/** Request-construction coverage for the deterministic typed GraphQL request factory. */
class GraphQLRequestFactoryTest {
    /** Verifies POST construction, headers, UTF-8 variables, and omission of absent optional identities. */
    @Test
    fun `request construction carries operation variables and utf8 without null noise`() {
        val request = GraphQLRequestFactory.makeRequest(
            operation = dedicationOperation(),
            endpoint = TEST_ENDPOINT,
        )

        assertEquals("POST", request.method)
        assertEquals(TEST_ENDPOINT, request.uri)
        assertEquals(GraphQLRequestFactory.JSON_MEDIA_TYPE, request.headers["Content-Type"])
        assertEquals(GraphQLRequestFactory.JSON_MEDIA_TYPE, request.headers["Accept"])
        assertEquals(ApiHttpRequest.DEFAULT_TIMEOUT_MILLIS, request.connectTimeoutMillis)
        assertEquals(ApiHttpRequest.DEFAULT_TIMEOUT_MILLIS, request.readTimeoutMillis)
        assertEquals(ApiHttpRequest.DEFAULT_TIMEOUT_MILLIS, request.totalTimeoutMillis)
        val bodyString = request.body.toString(Charsets.UTF_8)
        assertTrue(bodyString, bodyString.contains(ENTRY_NAME))
        assertTrue(bodyString, !bodyString.contains("seferIds"))

        val root = jsonBody(request)
        assertEquals("Dedications", root.getValue(OPERATION_NAME_KEY).jsonPrimitive.content)
        assertEquals(DedicationsOperation.QUERY, root.getValue(QUERY_KEY).jsonPrimitive.content)
        val context = root.getValue(VARIABLES_KEY).jsonObject.getValue(CONTEXT_KEY).jsonObject
        assertEquals(1, context.getValue("perekIds").jsonArray.first().jsonPrimitive.int)
        assertEquals(ENTRY_NAME, context.getValue("entryIds").jsonArray.first().jsonPrimitive.content)
        assertEquals(false, context.getValue("masora").jsonPrimitive.boolean)
    }

    /** Remote search operations carry the reference's wider bounded end-to-end budget onto the wire request. */
    @Test
    fun `search operation timeout reaches phase and total budgets`() {
        val request = GraphQLRequestFactory.makeRequest(
            operation = SearchArticlesOperation("שלום", 10),
            endpoint = TEST_ENDPOINT,
        )

        assertEquals(SEARCH_TIMEOUT_MILLIS, request.connectTimeoutMillis)
        assertEquals(SEARCH_TIMEOUT_MILLIS, request.readTimeoutMillis)
        assertEquals(SEARCH_TIMEOUT_MILLIS, request.totalTimeoutMillis)
    }

    /** Verifies canonical recursive key ordering and byte-for-byte deterministic request construction. */
    @Test
    fun `request body canonicalizes object keys deterministically`() {
        val firstBody = GraphQLRequestFactory.makeBody(dedicationOperation())
        val secondBody = GraphQLRequestFactory.makeBody(dedicationOperation())

        assertArrayEquals(firstBody, secondBody)
        val bodyString = firstBody.toString(Charsets.UTF_8)
        val operationNameIndex = bodyString.indexOf("\"operationName\"")
        val queryIndex = bodyString.indexOf("\"query\"")
        val variablesIndex = bodyString.indexOf("\"variables\"")
        assertTrue(operationNameIndex >= 0)
        assertTrue(operationNameIndex < queryIndex)
        assertTrue(queryIndex < variablesIndex)
        assertEquals(
            """{"entryIds":["משה"],"masora":false,"perekIds":[1]}""",
            jsonBody(firstBody).getValue(VARIABLES_KEY).jsonObject.getValue(CONTEXT_KEY).jsonObject.toString(),
        )
    }

    /** Verifies operations without variables still send the explicit empty variables object. */
    @Test
    fun `request body sends an empty object for operations without variables`() {
        val body = GraphQLRequestFactory.makeBody(GetStarterRevisionOperation())

        val variables = jsonBody(body).getValue(VARIABLES_KEY).jsonObject
        assertTrue(variables.isEmpty())
    }
}

private fun dedicationOperation(): DedicationsOperation = DedicationsOperation(
    context = DedicationContextInput(
        perekIds = listOf(1),
        entryIds = listOf(ENTRY_NAME),
        masora = false,
    ),
)

private fun jsonBody(request: ApiHttpRequest) = jsonBody(request.body)

private fun jsonBody(body: ByteArray) = GraphQLJson.format
    .parseToJsonElement(body.toString(Charsets.UTF_8))
    .jsonObject
