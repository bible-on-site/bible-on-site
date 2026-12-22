package com.tanah.daily929.dev.composition

import com.tanah.daily929.dev.config.AppBuildConfiguration
import com.tanah.daily929.dev.config.AppDeviceKind
import com.tanah.daily929.dev.config.LayeredAppConfiguration
import com.tanah.daily929.dev.contract.ApiRequestSigner
import com.tanah.daily929.dev.network.ApiSigningCredentialProvider
import com.tanah.daily929.dev.network.ApiTransport
import com.tanah.daily929.dev.network.CapturingLoopbackServer
import com.tanah.daily929.dev.network.JavaNetApiTransport
import com.tanah.daily929.dev.network.LOOPBACK_SERVER_PATH
import com.tanah.daily929.dev.network.READER_STARTER_REVISION_TRANSPORT_IO_LOG
import com.tanah.daily929.dev.network.RecordingReaderTransport
import com.tanah.daily929.dev.network.SigningApiTransport
import com.tanah.daily929.dev.network.operationName
import com.tanah.daily929.dev.network.readerJsonResponse
import com.tanah.daily929.dev.network.recordingDiagnosticLogger
import java.io.IOException
import java.net.URI
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

private const val PACKAGED_ENDPOINT = "https://packaged.example.test/graphql"
private const val ENVIRONMENT_ENDPOINT = "http://127.0.0.1:3003"
private const val CHANGED_ENVIRONMENT_ENDPOINT = "http://127.0.0.1:3004/graphql"
private const val TEST_KEY_ID = "poc-key-1"
private const val TEST_SECRET = "poc-secret-do-not-use-in-prod"
private const val TEST_TIMESTAMP = 1_770_000_000L
private const val TEST_NONCE = "01ab23cd45ef"
private const val USER_INFO_SECRET = "secret-user-info"
private const val STARTER_REVISION = "rev-17"
private const val STARTER_REVISION_RESPONSE = "{\"data\":{\"starterRevision\":\"rev-17\"}}"
private const val STARTER_REVISION_LOOPBACK_SIGNATURE =
    "424131acbc52549920185e9102f0f9dd8973233618f6ad852e302181a318f390"

/** Composition coverage for the layered-configuration/transport/diagnostics reader boundary. */
class ReaderGraphQLServiceFactoryTest {
    /** Verifies creation wires the exact layered endpoint into the typed operation client. */
    @Test
    fun `factory wires the layered endpoint into typed execution`() {
        val transport = RecordingReaderTransport(
            responses = listOf(readerJsonResponse(STARTER_REVISION_RESPONSE)),
        )
        val service = ReaderGraphQLServiceFactory(
            configuration = configuration(
                packagedValues = mapOf(LayeredAppConfiguration.API_URL_OVERRIDE_ASSET to PACKAGED_ENDPOINT),
                environment = mapOf(LayeredAppConfiguration.API_URL_ENVIRONMENT_VARIABLE to ENVIRONMENT_ENDPOINT)::get,
            ),
            transport = transport,
        ).create()

        assertEquals(STARTER_REVISION, service.getStarterRevision())

        assertEquals(URI.create(PACKAGED_ENDPOINT), transport.requests.single().uri)
    }

    /** Verifies the endpoint is resolved once at service creation rather than per operation. */
    @Test
    fun `factory resolves the endpoint once for the created service`() {
        var apiUrlEnvironmentReads = 0
        var currentEnvironmentEndpoint: String? = ENVIRONMENT_ENDPOINT
        val transport = RecordingReaderTransport(
            responses = listOf(
                readerJsonResponse(STARTER_REVISION_RESPONSE),
                readerJsonResponse("""{"data":{"starterRevision":"rev-18"}}"""),
            ),
        )
        val service = ReaderGraphQLServiceFactory(
            configuration = configuration { name ->
                if (name == LayeredAppConfiguration.API_URL_ENVIRONMENT_VARIABLE) {
                    apiUrlEnvironmentReads += 1
                    currentEnvironmentEndpoint
                } else {
                    null
                }
            },
            transport = transport,
        ).create()
        currentEnvironmentEndpoint = CHANGED_ENVIRONMENT_ENDPOINT

        assertEquals(1, apiUrlEnvironmentReads)
        assertEquals(STARTER_REVISION, service.getStarterRevision())
        assertEquals("rev-18", service.getStarterRevision())
        assertEquals(1, apiUrlEnvironmentReads)
        assertEquals(
            listOf(URI.create(ENVIRONMENT_ENDPOINT), URI.create(ENVIRONMENT_ENDPOINT)),
            transport.requests.map { request -> request.uri },
        )
    }

    /** Verifies creation preserves the injected signing transport instead of bypassing it. */
    @Test
    fun `factory executes through the injected signing transport`() {
        val recordingTransport = RecordingReaderTransport(
            responses = listOf(readerJsonResponse(STARTER_REVISION_RESPONSE)),
        )
        val signingTransport = signingTransport(recordingTransport)
        val service = ReaderGraphQLServiceFactory(
            configuration = configuration(
                packagedValues = mapOf(LayeredAppConfiguration.API_URL_OVERRIDE_ASSET to PACKAGED_ENDPOINT),
            ),
            transport = signingTransport,
        ).create()

        assertEquals(STARTER_REVISION, service.getStarterRevision())

        val headers = recordingTransport.requests.single().headers
        assertEquals(TEST_KEY_ID, headers[ApiRequestSigner.KEY_ID_HEADER])
        assertEquals(TEST_TIMESTAMP.toString(), headers[ApiRequestSigner.TIMESTAMP_HEADER])
        assertEquals(TEST_NONCE, headers[ApiRequestSigner.NONCE_HEADER])
        assertTrue(headers[ApiRequestSigner.SIGNATURE_HEADER]?.isNotEmpty() == true)
    }

    /** Verifies the complete composed chain executes a signed reader operation over real loopback HTTP. */
    @Test
    fun `factory executes the composed signed chain over loopback http`() {
        CapturingLoopbackServer(responseText = STARTER_REVISION_RESPONSE).use { server ->
            val endpoint = "${server.origin}$LOOPBACK_SERVER_PATH?ignored=true"
            val service = ReaderGraphQLServiceFactory(
                configuration = configuration(
                    packagedValues = mapOf(LayeredAppConfiguration.API_URL_OVERRIDE_ASSET to endpoint),
                ),
                transport = signingTransport(JavaNetApiTransport()),
            ).create()

            assertEquals(STARTER_REVISION, service.getStarterRevision())

            assertEquals("POST", server.method)
            assertEquals(LOOPBACK_SERVER_PATH, server.path)
            assertEquals("ignored=true", server.query)
            assertEquals("GetStarterRevision", operationName(server.body))
            assertEquals(TEST_KEY_ID, server.firstHeader(ApiRequestSigner.KEY_ID_HEADER))
            assertEquals(TEST_TIMESTAMP.toString(), server.firstHeader(ApiRequestSigner.TIMESTAMP_HEADER))
            assertEquals(TEST_NONCE, server.firstHeader(ApiRequestSigner.NONCE_HEADER))
            assertEquals(STARTER_REVISION_LOOPBACK_SIGNATURE, server.firstHeader(ApiRequestSigner.SIGNATURE_HEADER))
        }
    }

    /** Verifies creation wires the injected diagnostic logger into operation failure classification. */
    @Test
    fun `factory wires injected diagnostics into operation failures`() {
        val failure = IOException("loopback unavailable")
        val writes = mutableListOf<String>()
        val service = ReaderGraphQLServiceFactory(
            configuration = configuration(
                packagedValues = mapOf(LayeredAppConfiguration.API_URL_OVERRIDE_ASSET to PACKAGED_ENDPOINT),
            ),
            transport = RecordingReaderTransport(failure = failure),
            diagnosticLogger = recordingDiagnosticLogger(writes),
        ).create()

        val thrown = assertThrows(IOException::class.java) {
            service.getStarterRevision()
        }

        assertSame(failure, thrown)
        assertEquals(listOf(READER_STARTER_REVISION_TRANSPORT_IO_LOG), writes)
    }

    /** Verifies valid endpoint parsing preserves the exact path and query shape used on the wire. */
    @Test
    fun `endpoint parser preserves valid absolute http uri shapes`() {
        for (value in listOf(
            "https://api.example.test",
            "http://127.0.0.1:3003/graphql",
            "https://api.example.test/graphql?tenant=1",
        )) {
            assertEquals(URI.create(value), GraphQLEndpointParser.parse(value))
        }
    }

    /** Verifies deployment endpoint shapes outside the HTTP request contract fail before any exchange. */
    @Test
    fun `endpoint parser rejects invalid deployment shapes before transport use`() {
        for (value in listOf(
            "",
            "  ",
            "/relative/graphql",
            "ftp://api.example.test/graphql",
            "https://user:info@api.example.test/graphql",
            "https://api.example.test/graphql#fragment",
        )) {
            assertThrows(IllegalArgumentException::class.java) {
                GraphQLEndpointParser.parse(value)
            }
        }

        val transport = RecordingReaderTransport(
            responses = listOf(readerJsonResponse(STARTER_REVISION_RESPONSE)),
        )
        assertThrows(IllegalArgumentException::class.java) {
            ReaderGraphQLServiceFactory(
                configuration = configuration(
                    packagedValues = mapOf(LayeredAppConfiguration.API_URL_OVERRIDE_ASSET to "not absolute"),
                ),
                transport = transport,
            ).create()
        }
        assertTrue(transport.requests.isEmpty())
    }

    /** Verifies endpoint validation does not copy potentially secret user info into exception text. */
    @Test
    fun `endpoint validation excludes raw secrets from exception messages`() {
        for (value in listOf(
            "https://user:$USER_INFO_SECRET@api.example.test/graphql",
            "https://api.example.test/graph ql?$USER_INFO_SECRET",
        )) {
            val error = assertThrows(IllegalArgumentException::class.java) {
                GraphQLEndpointParser.parse(value)
            }

            assertFalse(error.message.orEmpty().contains(USER_INFO_SECRET))
        }
    }

    private fun signingTransport(delegate: ApiTransport): SigningApiTransport = SigningApiTransport(
        credentialProvider = ApiSigningCredentialProvider(
            packagedAssetReader = { "$TEST_KEY_ID:$TEST_SECRET" },
            environment = { null },
        ),
        delegate = delegate,
        unixSeconds = { TEST_TIMESTAMP },
        nonceFactory = { TEST_NONCE },
    )

    private fun configuration(
        packagedValues: Map<String, String> = emptyMap(),
        environment: (String) -> String? = { null },
    ): LayeredAppConfiguration = LayeredAppConfiguration(
        buildConfiguration = AppBuildConfiguration.DEBUG,
        deviceKind = AppDeviceKind.VIRTUAL,
        packagedValueReader = packagedValues::get,
        environment = environment,
    )
}
