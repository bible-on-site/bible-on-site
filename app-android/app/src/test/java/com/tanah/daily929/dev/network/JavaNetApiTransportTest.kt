package com.tanah.daily929.dev.network

import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketException
import java.net.SocketTimeoutException
import java.net.URI
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

private const val SERVER_ERROR_STATUS = 500
private const val SERVER_ERROR_RESPONSE = "server-error"
private const val GOLDEN_KEY_ID = "poc-key-1"
private const val GOLDEN_SECRET = "poc-secret-do-not-use-in-prod"
private const val GOLDEN_TIMESTAMP = 1_770_000_000L
private const val GOLDEN_NONCE = "01ab23cd45ef"
private const val GRAPHQL_SIGNATURE = "aa698df42d610cad859d10724cf31c01f2ced556c2a27dfd01de611f1d9ffa55"
private const val CUSTOM_HEADER = "x-test-header"
private const val CUSTOM_HEADER_VALUE = "present"
private const val POST_METHOD = "POST"
private const val TOTAL_BUDGET_TEST_MILLIS = 150
private const val SUPERVISED_RETURN_CEILING_MILLIS = 1_000

/** Loopback integration coverage for the platform HTTP transport. */
class JavaNetApiTransportTest {
    /** Verifies method, headers, exact bytes, response status, and response bytes over real HTTP. */
    @Test
    fun `execute performs the exact request and reads the response over loopback http`() {
        CapturingLoopbackServer().use { server ->
            val request = ApiHttpRequest(
                method = POST_METHOD,
                uri = URI.create("${server.origin}$LOOPBACK_SERVER_PATH?ignored=true"),
                body = goldenBody(),
                headers = mapOf(CUSTOM_HEADER to CUSTOM_HEADER_VALUE),
            )

            val response = JavaNetApiTransport().execute(request)

            assertEquals(LOOPBACK_SERVER_STATUS, response.statusCode)
            assertEquals(LOOPBACK_SERVER_RESPONSE, response.body.toString(Charsets.UTF_8))
            assertEquals(POST_METHOD, server.method)
            assertEquals(LOOPBACK_SERVER_PATH, server.path)
            assertEquals("ignored=true", server.query)
            assertEquals(CUSTOM_HEADER_VALUE, server.firstHeader(CUSTOM_HEADER))
            assertArrayEquals(goldenBody(), server.body)
        }
    }

    /** Verifies that an HTTP error status still returns the server error body to the caller. */
    @Test
    fun `execute reads the error body for an http error response`() {
        CapturingLoopbackServer(status = SERVER_ERROR_STATUS, responseText = SERVER_ERROR_RESPONSE).use { server ->
            val response = JavaNetApiTransport().execute(
                ApiHttpRequest(
                    method = POST_METHOD,
                    uri = URI.create("${server.origin}$LOOPBACK_SERVER_PATH"),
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
        CapturingLoopbackServer().use { server ->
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
                    uri = URI.create("${server.origin}$LOOPBACK_SERVER_PATH?ignored=true"),
                    body = goldenBody(),
                ),
            )

            assertEquals(LOOPBACK_SERVER_STATUS, response.statusCode)
            assertEquals(GOLDEN_KEY_ID, server.firstHeader("x-api-key-id"))
            assertEquals(GOLDEN_TIMESTAMP.toString(), server.firstHeader("x-api-timestamp"))
            assertEquals(GOLDEN_NONCE, server.firstHeader("x-api-nonce"))
            assertEquals(GRAPHQL_SIGNATURE, server.firstHeader("x-api-signature"))
        }
    }

    /** A server that accepts but never responds proves the total budget covers response waiting. */
    @Test
    fun `total timeout ends a response wait instead of multiplying connect and read budgets`() {
        BlackHoleLoopbackServer().use { server ->
            val startedNanos = System.nanoTime()

            assertThrows(SocketTimeoutException::class.java) {
                JavaNetApiTransport().execute(blackHoleRequest(server))
            }

            val elapsedMillis = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startedNanos)
            assertTrue(
                "total deadline returned after ${elapsedMillis}ms",
                elapsedMillis < SUPERVISED_RETURN_CEILING_MILLIS,
            )
        }
    }

    /** Cancellation is live while the blocking exchange is in flight, not only before it starts. */
    @Test
    fun `cancellation probe aborts an in-flight exchange promptly`() {
        BlackHoleLoopbackServer().use { server ->
            var probes = 0
            val startedNanos = System.nanoTime()

            assertThrows(HttpRequestCancelledException::class.java) {
                JavaNetApiTransport().execute(
                    blackHoleRequest(server),
                    {
                        probes += 1
                        probes > 1
                    },
                )
            }

            val elapsedMillis = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startedNanos)
            assertTrue(
                "cancellation returned after ${elapsedMillis}ms",
                elapsedMillis < SUPERVISED_RETURN_CEILING_MILLIS,
            )
        }
    }

    private fun blackHoleRequest(server: BlackHoleLoopbackServer): ApiHttpRequest = ApiHttpRequest(
        method = POST_METHOD,
        uri = URI.create("${server.origin}$LOOPBACK_SERVER_PATH"),
        body = goldenBody(),
        connectTimeoutMillis = ApiHttpRequest.DEFAULT_TIMEOUT_MILLIS,
        readTimeoutMillis = ApiHttpRequest.DEFAULT_TIMEOUT_MILLIS,
        totalTimeoutMillis = TOTAL_BUDGET_TEST_MILLIS,
    )

    private fun goldenBody(): ByteArray =
        """{"query":"{ starter { generatedAt } }"}""".toByteArray(Charsets.UTF_8)
}

/** Loopback socket that accepts one HTTP connection and deliberately never writes a response. */
private class BlackHoleLoopbackServer : AutoCloseable {
    // Keep the bind literal inline so static analysis can prove this test server is loopback-only.
    private val listener = ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))

    @Volatile
    private var acceptedSocket: Socket? = null

    @Volatile
    private var closed = false

    private val acceptThread = Thread {
        try {
            acceptedSocket = listener.accept()
        } catch (error: SocketException) {
            if (!closed) {
                throw error
            }
        }
    }.apply {
        isDaemon = true
        start()
    }

    val origin: String
        get() = "http://${listener.inetAddress.hostAddress}:${listener.localPort}"

    override fun close() {
        closed = true
        acceptedSocket?.close()
        listener.close()
        acceptThread.join(ACCEPT_THREAD_JOIN_MILLIS)
    }

    private companion object {
        private const val ACCEPT_THREAD_JOIN_MILLIS = 200L
    }
}
