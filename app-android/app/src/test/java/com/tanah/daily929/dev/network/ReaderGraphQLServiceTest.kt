package com.tanah.daily929.dev.network

import com.tanah.daily929.dev.diagnostics.DiagnosticLogSink
import com.tanah.daily929.dev.diagnostics.DiagnosticLogger
import java.io.IOException
import java.net.URI
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

internal const val READER_TEST_STATUS_OK = 200
internal const val READER_TEST_PEREK_ID = 9
internal const val READER_TEST_ARTICLE_ID = 594
internal val READER_TEST_ENDPOINT: URI = URI.create("https://api.example.test/graphql")
internal const val READER_STARTER_REVISION_TRANSPORT_IO_LOG =
    "WARNING|TanahNative|reader-graphql.get-starter-revision detail=transport-io errorType=IOException"

/** Successful-operation coverage for the feature-facing reader GraphQL boundary. */
class ReaderGraphQLServiceTest {
    /** Verifies unknown revision validation retries once and remembers the legacy projection. */
    @Test
    fun `unknown revision validation retries once and remembers the legacy projection`() {
        val legacy = readerJsonResponse("""
            {"data":{"articleById":{"id":1,"perekId":2,"authorId":3,"abstract":null,
            "articleContent":"body","name":"title","priority":0,"readingMetric":null,"progressUnits":[]}}}
        """)
        val rejection = readerJsonResponse(
            """{"errors":[{"message":"Cannot query field 'revision' on type 'Article'."}]}""",
        )
        val transport = RecordingReaderTransport(listOf(rejection, legacy, legacy))
        val client = GraphQLOperationClient(endpoint = READER_TEST_ENDPOINT, transport = transport)
        val service = ReaderGraphQLService(client)
        assertNull(checkNotNull(service.getArticleById(1)).revision)
        assertEquals("body", checkNotNull(service.getArticleById(1)).articleContent)
        val queries = transport.requests.map {
            GraphQLJson.format.parseToJsonElement(it.body.toString(Charsets.UTF_8))
                .jsonObject.getValue("query").jsonPrimitive.content
        }
        assertTrue(queries.first().contains("revision"))
        assertFalse(queries[1].contains("revision"))
        assertEquals(queries[1], queries[2])
    }

    /** Verifies every reader method executes its typed operation and unwraps only its success payload. */
    @Test
    fun `reader methods execute typed operations and unwrap success payloads`() {
        val writes = mutableListOf<String>()
        val transport = RecordingReaderTransport(
            listOf(
                readerJsonResponse("""{"data":{"starterRevision":"rev-17"}}"""),
                readerJsonResponse(
                    """
                    {"data":{"starter":{"revision":"starter-rev","authors":[],"articles":[],
                    "perekArticlesCounters":[],"articleHebrewDateOverrides":[],"perekIllustrations":[]}}}
                    """,
                ),
                readerJsonResponse("""{"data":{"articlesByPerekId":[]}}"""),
                readerJsonResponse("""{"data":{"articleById":null}}"""),
                readerJsonResponse("""{"data":{"dedications":[]}}"""),
            ),
        )
        val service = ReaderGraphQLService(
            operationClient = GraphQLOperationClient(endpoint = READER_TEST_ENDPOINT, transport = transport),
            diagnosticLogger = recordingDiagnosticLogger(writes),
        )

        assertEquals("rev-17", service.getStarterRevision())
        assertEquals("starter-rev", service.getStarter().revision)
        assertTrue(service.getArticlesByPerekId(READER_TEST_PEREK_ID).isEmpty())
        assertNull(service.getArticleById(READER_TEST_ARTICLE_ID))
        assertTrue(
            service.getDedications(DedicationContextInput(perekIds = listOf(READER_TEST_PEREK_ID))).isEmpty(),
        )

        assertEquals(
            listOf(
                "GetStarterRevision",
                "GetStarter",
                "ArticlesByPerekId",
                "ArticleById",
                "Dedications",
            ),
            transport.requests.map(::operationName),
        )
        assertTrue(writes.isEmpty())
    }

    /** The search service forwards the exact live cancellation probe into the typed client boundary. */
    @Test
    fun `article search forwards its cancellation probe`() {
        val transport = RecordingReaderTransport(
            listOf(readerJsonResponse("""{"data":{"searchArticles":null}}""")),
        )
        val service = ReaderGraphQLService(
            operationClient = GraphQLOperationClient(endpoint = READER_TEST_ENDPOINT, transport = transport),
        )
        val cancellationProbe = { false }

        service.searchArticles("שלום", 10, isCancelled = cancellationProbe)

        assertEquals(cancellationProbe, transport.cancellationProbes.single())
    }
}

internal class RecordingReaderTransport(
    responses: List<ApiHttpResponse> = emptyList(),
    private val failure: IOException? = null,
) : ApiTransport {
    private val responseQueue = ArrayDeque(responses)
    private val recordedRequests = mutableListOf<ApiHttpRequest>()
    private val recordedCancellationProbes = mutableListOf<() -> Boolean>()

    val requests: List<ApiHttpRequest>
        get() = recordedRequests.toList()

    val cancellationProbes: List<() -> Boolean>
        get() = recordedCancellationProbes.toList()

    override fun execute(request: ApiHttpRequest): ApiHttpResponse {
        recordedRequests += request
        failure?.let { throw it }
        return responseQueue.removeFirst()
    }

    override fun execute(request: ApiHttpRequest, isCancelled: () -> Boolean): ApiHttpResponse {
        recordedCancellationProbes += isCancelled
        return execute(request)
    }
}

internal fun readerJsonResponse(
    body: String,
    statusCode: Int = READER_TEST_STATUS_OK,
): ApiHttpResponse = ApiHttpResponse(statusCode, body.trimIndent().toByteArray(Charsets.UTF_8))

internal fun recordingDiagnosticLogger(writes: MutableList<String>): DiagnosticLogger = DiagnosticLogger(
    DiagnosticLogSink { severity, tag, message ->
        writes += "$severity|$tag|$message"
    },
)

internal fun operationName(request: ApiHttpRequest): String = operationName(request.body)

internal fun operationName(body: ByteArray): String = GraphQLJson.format
    .parseToJsonElement(body.toString(Charsets.UTF_8))
    .jsonObject
    .getValue("operationName")
    .jsonPrimitive
    .content
