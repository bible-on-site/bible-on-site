package com.tanah.daily929.dev.network

import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import java.net.InetSocketAddress
import java.net.URI
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test

private const val SERVER_STATUS = 202
private const val SERVER_ERROR_STATUS = 500
private const val SERVER_RESPONSE = "{\"ok\":true}"
private const val SERVER_ERROR_RESPONSE = "server-error"
private const val SERVER_PATH = "/graphql"
private const val GOLDEN_KEY_ID = "poc-key-1"
private const val GOLDEN_SECRET = "poc-secret-do-not-use-in-prod"
private const val GOLDEN_TIMESTAMP = 1_770_000_000L
private const val GOLDEN_NONCE = "01ab23cd45ef"
private const val GRAPHQL_SIGNATURE = "aa698df42d610cad859d10724cf31c01f2ced556c2a27dfd01de611f1d9ffa55"
private const val CUSTOM_HEADER = "x-test-header"
private const val CUSTOM_HEADER_VALUE = "present"
private const val POST_METHOD = "POST"

/** Loopback integration coverage for the platform HTTP transport. */
class JavaNetApiTransportTest {
    /** Verifies method, headers, exact bytes, response status, and response bytes over real HTTP. */
    @Test
    fun `execute performs the exact request and reads the response over loopback http`() {
        CapturingServer().use { server ->
            val request = ApiHttpRequest(
                method = POST_METHOD,
                uri = URI.create("${server.origin}$SERVER_PATH?ignored=true"),
                body = goldenBody(),
                headers = mapOf(CUSTOM_HEADER to CUSTOM_HEADER_VALUE),
            )

            val response = JavaNetApiTransport().execute(request)

            assertEquals(SERVER_STATUS, response.statusCode)
            assertEquals(SERVER_RESPONSE, response.body.toString(Charsets.UTF_8))
            assertEquals(POST_METHOD, server.method)
            assertEquals(SERVER_PATH, server.path)
            assertEquals("ignored=true", server.query)
            assertEquals(CUSTOM_HEADER_VALUE, server.firstHeader(CUSTOM_HEADER))
            assertArrayEquals(goldenBody(), server.body)
        }
    }

    /** Verifies that an HTTP error status still returns the server error body to the caller. */
    @Test
    fun `execute reads the error body for an http error response`() {
        CapturingServer(status = SERVER_ERROR_STATUS, responseText = SERVER_ERROR_RESPONSE).use { server ->
            val response = JavaNetApiTransport().execute(
                ApiHttpRequest(
                    method = POST_METHOD,
                    uri = URI.create("${server.origin}$SERVER_PATH"),
                    body = goldenBody(),
                ),
            )

            assertEquals(SERVER_ERROR_STATUS, response.statusCode)
            assertEquals(SERVER_ERROR_RESPONSE, response.body.toString(Charsets.UTF_8))
        }
    }

    /** Verifies the signing decorator and platform transport together against a real HTTP server. */
    @Test
    fun `signing transport sends the canonical headers over loopback http`() {
        CapturingServer().use { server ->
            val transport = SigningApiTransport(
                credentialProvider = ApiSigningCredentialProvider(
                    packagedAssetReader = { "$GOLDEN_KEY_ID:$GOLDEN_SECRET" },
                    environment = { null },
                ),
                delegate = JavaNetApiTransport(),
                unixSeconds = { GOLDEN_TIMESTAMP },
                nonceFactory = { GOLDEN_NONCE },
            )

            val response = transport.execute(
                ApiHttpRequest(
                    method = POST_METHOD,
                    uri = URI.create("${server.origin}$SERVER_PATH?ignored=true"),
                    body = goldenBody(),
                ),
            )

            assertEquals(SERVER_STATUS, response.statusCode)
            assertEquals(GOLDEN_KEY_ID, server.firstHeader("x-api-key-id"))
            assertEquals(GOLDEN_TIMESTAMP.toString(), server.firstHeader("x-api-timestamp"))
            assertEquals(GOLDEN_NONCE, server.firstHeader("x-api-nonce"))
            assertEquals(GRAPHQL_SIGNATURE, server.firstHeader("x-api-signature"))
        }
    }

    private fun goldenBody(): ByteArray =
        "{\"query\":\"{ starter { generatedAt } }\"}".toByteArray(Charsets.UTF_8)
}

private class CapturingServer(
    private val status: Int = SERVER_STATUS,
    private val responseText: String = SERVER_RESPONSE,
) : AutoCloseable {
    private val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
    private var capturedBody = ByteArray(0)

    val origin: String
        get() = "http://$LOOPBACK_HOST:${server.address.port}"

    var method: String? = null
        private set
    var path: String? = null
        private set
    var query: String? = null
        private set

    val body: ByteArray
        get() = capturedBody.copyOf()

    init {
        server.createContext(SERVER_PATH) { exchange -> capture(exchange) }
        server.start()
    }

    /** Returns one captured request header using the platform's case-insensitive header map. */
    fun firstHeader(name: String): String? = serverHeaders[name]?.firstOrNull()

    private var serverHeaders = emptyMap<String, List<String>>()

    private fun capture(exchange: HttpExchange) {
        method = exchange.requestMethod
        path = exchange.requestURI.path
        query = exchange.requestURI.rawQuery
        serverHeaders = exchange.requestHeaders.mapKeys { (name, _) -> name.lowercase() }
        capturedBody = exchange.requestBody.use { input -> input.readBytes() }
        val response = responseText.toByteArray(Charsets.UTF_8)
        exchange.sendResponseHeaders(status, response.size.toLong())
        exchange.responseBody.use { output -> output.write(response) }
    }

    override fun close() {
        server.stop(0)
    }

    private companion object {
        private const val LOOPBACK_HOST = "127.0.0.1"
    }
}
