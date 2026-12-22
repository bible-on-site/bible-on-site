package com.tanah.daily929.dev.network

import com.tanah.daily929.dev.contract.ApiRequestSigner
import com.tanah.daily929.dev.contract.ApiSigningCredential
import java.io.IOException
import java.net.URI
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Assert.assertThrows
import org.junit.Test

private const val TEST_STATUS = 200
private const val ERROR_STATUS = 401
private const val TEST_PEREK_ID = 9
private const val TEST_ARTICLE_ID = 594
private const val TEST_KEY_ID = "poc-key-1"
private const val TEST_SECRET = "poc-secret-do-not-use-in-prod"
private const val TEST_TIMESTAMP = 1_770_000_000L
private const val TEST_NONCE = "01ab23cd45ef"
private val TEST_ENDPOINT: URI = URI.create("https://api.example.test/")

/** Request-construction and failure-mapping coverage for the typed GraphQL boundary. */
class GraphQLOperationTest {
    /** Verifies POST construction, headers, UTF-8 variables, and omission of absent optional identities. */
    @Test
    fun `request construction carries operation variables and utf8 without null noise`() {
        val operation = DedicationsOperation(
            context = DedicationContextInput(
                perekIds = listOf(1),
                entryIds = listOf("משה"),
                masora = false,
            ),
        )

        val request = GraphQLRequestFactory.makeRequest(
            operation = operation,
            endpoint = TEST_ENDPOINT,
        )

        assertEquals("POST", request.method)
        assertEquals(TEST_ENDPOINT, request.uri)
        assertEquals(GraphQLRequestFactory.JSON_MEDIA_TYPE, request.headers["Content-Type"])
        assertEquals(GraphQLRequestFactory.JSON_MEDIA_TYPE, request.headers["Accept"])
        val bodyString = request.body.toString(Charsets.UTF_8)
        assertTrue(bodyString, bodyString.contains("משה"))
        assertTrue(bodyString, !bodyString.contains("seferIds"))

        val root = jsonBody(request)
        assertEquals("Dedications", root.getValue("operationName").jsonPrimitive.content)
        assertEquals(DedicationsOperation.QUERY, root.getValue("query").jsonPrimitive.content)
        val context = root.getValue("variables").jsonObject.getValue("context").jsonObject
        assertEquals(1, context.getValue("perekIds").jsonArray.first().jsonPrimitive.int)
        assertEquals("משה", context.getValue("entryIds").jsonArray.first().jsonPrimitive.content)
        assertEquals(false, context.getValue("masora").jsonPrimitive.boolean)
    }

    /** Verifies canonical recursive key ordering and byte-for-byte deterministic request construction. */
    @Test
    fun `request body canonicalizes object keys deterministically`() {
        val operation = DedicationsOperation(
            context = DedicationContextInput(
                perekIds = listOf(1),
                entryIds = listOf("משה"),
                masora = false,
            ),
        )

        val firstBody = GraphQLRequestFactory.makeBody(operation)
        val secondBody = GraphQLRequestFactory.makeBody(operation)

        assertArrayEquals(firstBody, secondBody)
        val bodyString = firstBody.toString(Charsets.UTF_8)
        val operationNameIndex = bodyString.indexOf("\"operationName\"")
        val queryIndex = bodyString.indexOf("\"query\"")
        val variablesIndex = bodyString.indexOf("\"variables\"")
        assertTrue(operationNameIndex >= 0)
        assertTrue(operationNameIndex < queryIndex)
        assertTrue(queryIndex < variablesIndex)
        assertEquals(
            "{\"entryIds\":[\"משה\"],\"masora\":false,\"perekIds\":[1]}",
            jsonBody(firstBody).getValue("variables").jsonObject.getValue("context").jsonObject.toString(),
        )
    }

    /** Verifies operations without variables still send the explicit empty variables object. */
    @Test
    fun `request body sends an empty object for operations without variables`() {
        val body = GraphQLRequestFactory.makeBody(GetStarterRevisionOperation())

        val variables = jsonBody(body).getValue("variables").jsonObject
        assertTrue(variables.isEmpty())
    }

    /** Verifies successful typed execution and use of the constructed request body at the transport edge. */
    @Test
    fun `client decodes a successful typed operation and sends the constructed body`() {
        val transport = RecordingGraphQLTransport(successfulArticleListBody())
        val client = GraphQLOperationClient(endpoint = TEST_ENDPOINT, transport = transport)

        val data = client.execute(ArticlesByPerekIdOperation(TEST_PEREK_ID))

        assertEquals(listOf(1), data.articlesByPerekId.map { it.id })
        val request = transport.requests.single()
        val root = jsonBody(request)
        assertEquals("ArticlesByPerekId", root.getValue("operationName").jsonPrimitive.content)
        assertEquals(TEST_PEREK_ID, root.getValue("variables").jsonObject.getValue("perekId").jsonPrimitive.int)
    }

    /** Verifies GraphQL errors decode with locations, typed path elements, and extension trees. */
    @Test
    fun `graphql errors map with locations path and extensions`() {
        val responseBody = """
            {"data":null,"errors":[{"message":"Article Not Found","locations":[{"line":1,
            "column":19}],"path":["articleById",0],"extensions":{"code":"NOT_FOUND","statusCode":404}}]}
        """.toByteArray(Charsets.UTF_8)
        val client = GraphQLOperationClient(
            endpoint = TEST_ENDPOINT,
            transport = RecordingGraphQLTransport(responseBody),
        )

        val error = assertThrows(GraphQLOperationException.GraphQLErrors::class.java) {
            client.execute(ArticleByIdOperation(TEST_ARTICLE_ID))
        }

        val graphQLError = error.errors.single()
        assertEquals("Article Not Found", graphQLError.message)
        assertEquals(1, graphQLError.locations?.single()?.line)
        assertEquals(19, graphQLError.locations?.single()?.column)
        assertEquals(
            listOf(
                GraphQLResponsePathElement.Field("articleById"),
                GraphQLResponsePathElement.Index(0),
            ),
            graphQLError.path,
        )
        assertEquals("NOT_FOUND", graphQLError.extensions?.get("code")?.jsonPrimitive?.content)
        assertEquals(404, graphQLError.extensions?.get("statusCode")?.jsonPrimitive?.int)
    }

    /** Verifies an error envelope wins over data rather than becoming successful empty content. */
    @Test
    fun `graphql errors win over partial response data`() {
        val responseBody = """
            {"data":{"starterRevision":"42"},"errors":[{"message":"partial failure"}]}
        """.toByteArray(Charsets.UTF_8)
        val client = GraphQLOperationClient(
            endpoint = TEST_ENDPOINT,
            transport = RecordingGraphQLTransport(responseBody),
        )

        val error = assertThrows(GraphQLOperationException.GraphQLErrors::class.java) {
            client.execute(GetStarterRevisionOperation())
        }

        assertEquals("partial failure", error.errors.single().message)
    }

    /** Verifies missing data and malformed typed shapes map deterministically. */
    @Test
    fun `response shape failures map deterministically`() {
        val missingDataClient = GraphQLOperationClient(
            endpoint = TEST_ENDPOINT,
            transport = RecordingGraphQLTransport("""{"data":null}""".toByteArray(Charsets.UTF_8)),
        )
        assertThrows(GraphQLOperationException.MissingData::class.java) {
            missingDataClient.execute(GetStarterRevisionOperation())
        }

        val malformedClient = GraphQLOperationClient(
            endpoint = TEST_ENDPOINT,
            transport = RecordingGraphQLTransport(
                """
                {"data":{"starter":{"authors":[{"id":null,"articlesCount":0,"details":"","name":""}],
                "articles":[],"perekArticlesCounters":[],"articleHebrewDateOverrides":[],
                "perekIllustrations":[]}}}
                """.toByteArray(Charsets.UTF_8),
            ),
        )
        val error = assertThrows(GraphQLOperationException.MalformedResponse::class.java) {
            malformedClient.execute(GetStarterOperation())
        }
        assertTrue(error.reason.isNotEmpty())
        assertTrue(error.decodeFailure is SerializationException)
        assertSame(error.decodeFailure, error.cause)
    }

    /** Verifies a non-success HTTP status maps before any response-body decoding. */
    @Test
    fun `non success http status maps before graphql decoding`() {
        val client = GraphQLOperationClient(
            endpoint = TEST_ENDPOINT,
            transport = RecordingGraphQLTransport(ByteArray(0), statusCode = ERROR_STATUS),
        )

        val error = assertThrows(GraphQLOperationException.HttpStatus::class.java) {
            client.execute(GetStarterRevisionOperation())
        }

        assertEquals(ERROR_STATUS, error.statusCode)
    }

    /** Verifies network transport failures propagate unchanged to the feature-service degradation edge. */
    @Test
    fun `transport io failures propagate unchanged`() {
        val failure = IOException("loopback failure")
        val client = GraphQLOperationClient(
            endpoint = TEST_ENDPOINT,
            transport = ApiTransport { throw failure },
        )

        val thrown = assertThrows(IOException::class.java) {
            client.execute(GetStarterRevisionOperation())
        }

        assertSame(failure, thrown)
    }

    /** Verifies the signing decorator signs the exact canonical typed-operation bytes. */
    @Test
    fun `signing integration uses the exact typed request body`() {
        val operation = ArticlesByPerekIdOperation(TEST_PEREK_ID)
        val unsignedRequest = GraphQLRequestFactory.makeRequest(operation, TEST_ENDPOINT)
        val transport = RecordingGraphQLTransport(successfulArticleListBody())
        val signingTransport = SigningApiTransport(
            credentialProvider = credentialProvider("$TEST_KEY_ID:$TEST_SECRET"),
            delegate = transport,
            unixSeconds = { TEST_TIMESTAMP },
            nonceFactory = { TEST_NONCE },
        )
        val client = GraphQLOperationClient(endpoint = TEST_ENDPOINT, transport = signingTransport)

        client.execute(operation)

        val signedRequest = transport.requests.single()
        assertArrayEquals(unsignedRequest.body, signedRequest.body)
        val expectedSignature = ApiRequestSigner.sign(
            credential = requireNotNull(ApiSigningCredential.parse("$TEST_KEY_ID:$TEST_SECRET")),
            input = ApiRequestSigner.SigningInput(
                method = "POST",
                path = "/",
                unixTimestamp = TEST_TIMESTAMP,
                nonce = TEST_NONCE,
                body = unsignedRequest.body,
            ),
        ).signature
        assertEquals(expectedSignature, signedRequest.headers[ApiRequestSigner.SIGNATURE_HEADER])
    }

    /** Verifies unsigned development execution passes typed operations through without signing headers. */
    @Test
    fun `unsigned development passes typed operations through unchanged`() {
        val operation = ArticleByIdOperation(TEST_ARTICLE_ID)
        val unsignedRequest = GraphQLRequestFactory.makeRequest(operation, TEST_ENDPOINT)
        val transport = RecordingGraphQLTransport(successfulArticleDetailBody())
        val signingTransport = SigningApiTransport(
            credentialProvider = credentialProvider(null),
            delegate = transport,
            unixSeconds = { TEST_TIMESTAMP },
            nonceFactory = { TEST_NONCE },
        )
        val client = GraphQLOperationClient(endpoint = TEST_ENDPOINT, transport = signingTransport)

        val data = client.execute(operation)

        assertEquals(TEST_ARTICLE_ID, data.articleById?.id)
        val passedThrough = transport.requests.single()
        assertArrayEquals(unsignedRequest.body, passedThrough.body)
        assertEquals(GraphQLRequestFactory.JSON_MEDIA_TYPE, passedThrough.headers["Content-Type"])
        assertNull(passedThrough.headers[ApiRequestSigner.KEY_ID_HEADER])
        assertNull(passedThrough.headers[ApiRequestSigner.SIGNATURE_HEADER])
    }
}

private class RecordingGraphQLTransport(
    body: ByteArray,
    private val statusCode: Int = TEST_STATUS,
) : ApiTransport {
    private val responseBody = body.copyOf()
    private val recordedRequests = mutableListOf<ApiHttpRequest>()

    val requests: List<ApiHttpRequest>
        get() = recordedRequests.toList()

    override fun execute(request: ApiHttpRequest): ApiHttpResponse {
        recordedRequests += request
        return ApiHttpResponse(statusCode, responseBody)
    }
}

private fun jsonBody(request: ApiHttpRequest) = jsonBody(request.body)

private fun jsonBody(body: ByteArray) = GraphQLJson.format
    .parseToJsonElement(body.toString(Charsets.UTF_8))
    .jsonObject

private fun credentialProvider(packagedCredential: String?): ApiSigningCredentialProvider =
    ApiSigningCredentialProvider(
        packagedAssetReader = { packagedCredential },
        environment = { null },
    )

private fun successfulArticleListBody(): ByteArray = """
    {"data":{"articlesByPerekId":[{"id":1,"perekId":9,"authorId":2,"abstract":null,
    "name":"article","priority":10,"readingMetric":null}]}}
""".toByteArray(Charsets.UTF_8)

private fun successfulArticleDetailBody(): ByteArray = """
    {"data":{"articleById":{"id":594,"perekId":1,"authorId":7,"abstract":null,
    "articleContent":"<p>body</p>","name":"article","priority":10,"revision":3,
    "readingMetric":null,"progressUnits":[]}}}
""".toByteArray(Charsets.UTF_8)
