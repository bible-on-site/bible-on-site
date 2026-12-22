package com.tanah.daily929.dev.network

import java.io.IOException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

private const val READER_TEST_STATUS_ERROR = 401
private const val SERVER_MESSAGE = "server message with credential material and user input"
private const val PROGRAMMING_FAILURE_MESSAGE = "programming failure"
private const val STARTER_REVISION_HTTP_STATUS_LOG =
    "WARNING|TanahNative|reader-graphql.get-starter-revision detail=http-status errorType=HttpStatus"
private const val STARTER_REVISION_GRAPHQL_ERRORS_LOG =
    "ERROR|TanahNative|reader-graphql.get-starter-revision detail=graphql-errors errorType=GraphQLErrors"
private const val STARTER_REVISION_MISSING_DATA_LOG =
    "ERROR|TanahNative|reader-graphql.get-starter-revision detail=missing-data errorType=MissingData"
private const val STARTER_REVISION_MALFORMED_LOG =
    "ERROR|TanahNative|reader-graphql.get-starter-revision detail=malformed-response errorType=MalformedResponse"

/** Failure-classification coverage for the feature-facing reader GraphQL boundary. */
class ReaderGraphQLServiceFailureTest {
    /** Verifies a non-success HTTP status is logged once as a warning and reaches the caller typed. */
    @Test
    fun `http status failure logs once and rethrows the typed failure`() {
        val writes = mutableListOf<String>()
        val service = failingService(
            writes,
            RecordingReaderTransport(
                responses = listOf(readerJsonResponse("", statusCode = READER_TEST_STATUS_ERROR)),
            ),
        )

        val error = assertThrows(GraphQLOperationException.HttpStatus::class.java) {
            service.getStarterRevision()
        }

        assertEquals(READER_TEST_STATUS_ERROR, error.statusCode)
        assertEquals(listOf(STARTER_REVISION_HTTP_STATUS_LOG), writes)
    }

    /** Verifies GraphQL errors are contract failures without copying server messages into diagnostics. */
    @Test
    fun `graphql errors log the machine classification without server content`() {
        val writes = mutableListOf<String>()
        val service = failingService(
            writes,
            RecordingReaderTransport(
                responses = listOf(
                    readerJsonResponse("""{"data":null,"errors":[{"message":"$SERVER_MESSAGE"}]}"""),
                ),
            ),
        )

        val error = assertThrows(GraphQLOperationException.GraphQLErrors::class.java) {
            service.getStarterRevision()
        }

        assertEquals(SERVER_MESSAGE, error.errors.single().message)
        assertEquals(listOf(STARTER_REVISION_GRAPHQL_ERRORS_LOG), writes)
        assertFalse(writes.single().contains(SERVER_MESSAGE))
    }

    /** Verifies absent data and malformed typed shapes map to distinct contract-failure diagnostics. */
    @Test
    fun `missing and malformed responses have distinct error diagnostics`() {
        val missingWrites = mutableListOf<String>()
        val missingService = failingService(
            missingWrites,
            RecordingReaderTransport(responses = listOf(readerJsonResponse("""{"data":null}"""))),
        )
        assertThrows(GraphQLOperationException.MissingData::class.java) {
            missingService.getStarterRevision()
        }

        val malformedWrites = mutableListOf<String>()
        val malformedService = failingService(
            malformedWrites,
            RecordingReaderTransport(
                responses = listOf(readerJsonResponse("""{"data":{"starterRevision":17}}""")),
            ),
        )
        assertThrows(GraphQLOperationException.MalformedResponse::class.java) {
            malformedService.getStarterRevision()
        }

        assertEquals(listOf(STARTER_REVISION_MISSING_DATA_LOG), missingWrites)
        assertEquals(listOf(STARTER_REVISION_MALFORMED_LOG), malformedWrites)
    }

    /** Verifies transport failures are logged once as degradation warnings and rethrown unchanged. */
    @Test
    fun `transport io failure logs once and rethrows unchanged`() {
        val failure = IOException(SERVER_MESSAGE)
        val writes = mutableListOf<String>()
        val service = failingService(writes, RecordingReaderTransport(failure = failure))

        val thrown = assertThrows(IOException::class.java) {
            service.getStarterRevision()
        }

        assertSame(failure, thrown)
        assertEquals(listOf(READER_STARTER_REVISION_TRANSPORT_IO_LOG), writes)
        assertFalse(writes.single().contains(SERVER_MESSAGE))
    }

    /** Verifies non-I/O programming failures propagate without being hidden or logged as degradation. */
    @Test
    fun `programming failures propagate without diagnostics`() {
        val failure = IllegalStateException(PROGRAMMING_FAILURE_MESSAGE)
        val writes = mutableListOf<String>()
        val service = ReaderGraphQLService(
            operationClient = GraphQLOperationClient(
                endpoint = READER_TEST_ENDPOINT,
                transport = ApiTransport { throw failure },
            ),
            diagnosticLogger = recordingDiagnosticLogger(writes),
        )

        val thrown = assertThrows(IllegalStateException::class.java) {
            service.getStarterRevision()
        }

        assertSame(failure, thrown)
        assertTrue(writes.isEmpty())
    }

    /** Verifies each operation owns a stable machine action token that carries no identifiers or variables. */
    @Test
    fun `operation failures use stable action tokens without variables`() {
        val logs = listOf(
            captureIoLog { getStarterRevision() },
            captureIoLog { getStarter() },
            captureIoLog { getArticlesByPerekId(READER_TEST_PEREK_ID) },
            captureIoLog { getArticleById(READER_TEST_ARTICLE_ID) },
            captureIoLog { getDedications(DedicationContextInput(perekIds = listOf(READER_TEST_PEREK_ID))) },
        )

        assertEquals(
            listOf(
                READER_STARTER_REVISION_TRANSPORT_IO_LOG,
                "WARNING|TanahNative|reader-graphql.get-starter detail=transport-io errorType=IOException",
                "WARNING|TanahNative|reader-graphql.articles-by-perek-id detail=transport-io errorType=IOException",
                "WARNING|TanahNative|reader-graphql.article-by-id detail=transport-io errorType=IOException",
                "WARNING|TanahNative|reader-graphql.dedications detail=transport-io errorType=IOException",
            ),
            logs,
        )
        assertTrue(logs.none { it.contains(READER_TEST_PEREK_ID.toString()) })
        assertTrue(logs.none { it.contains(READER_TEST_ARTICLE_ID.toString()) })
    }

    private fun failingService(
        writes: MutableList<String>,
        transport: RecordingReaderTransport,
    ): ReaderGraphQLService = ReaderGraphQLService(
        operationClient = GraphQLOperationClient(
            endpoint = READER_TEST_ENDPOINT,
            transport = transport,
        ),
        diagnosticLogger = recordingDiagnosticLogger(writes),
    )

    private fun captureIoLog(call: ReaderGraphQLService.() -> Any?): String {
        val failure = IOException(SERVER_MESSAGE)
        val writes = mutableListOf<String>()
        val service = ReaderGraphQLService(
            operationClient = GraphQLOperationClient(
                endpoint = READER_TEST_ENDPOINT,
                transport = ApiTransport { throw failure },
            ),
            diagnosticLogger = recordingDiagnosticLogger(writes),
        )

        val thrown = assertThrows(IOException::class.java) {
            val result = service.call()
            throw AssertionError("Expected IOException but received $result")
        }

        assertSame(failure, thrown)
        return writes.single()
    }
}
