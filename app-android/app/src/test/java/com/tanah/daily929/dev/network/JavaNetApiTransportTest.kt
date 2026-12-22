package com.tanah.daily929.dev.network

import java.net.URI
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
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

    private fun goldenBody(): ByteArray =
        "{\"query\":\"{ starter { generatedAt } }\"}".toByteArray(Charsets.UTF_8)
}
