package com.tanah.daily929.dev.network

import java.net.URI
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

private const val GOLDEN_KEY_ID = "poc-key-1"
private const val GOLDEN_SECRET = "poc-secret-do-not-use-in-prod"
private const val GOLDEN_TIMESTAMP = 1_770_000_000L
private const val GOLDEN_NONCE = "01ab23cd45ef"
private const val GOLDEN_SIGNATURE = "2aa0b630b4708872da3f898c176abf9bc577ac0e351565443816cd7a37fd2201"
private const val GRAPHQL_SIGNATURE = "aa698df42d610cad859d10724cf31c01f2ced556c2a27dfd01de611f1d9ffa55"
private const val TEST_STATUS = 200
private const val CUSTOM_HEADER = "x-test-header"
private const val CUSTOM_HEADER_VALUE = "present"
private const val API_NONCE_HEADER = "x-api-nonce"
private const val API_SIGNATURE_HEADER = "x-api-signature"
private const val STALE_HEADER_VALUE = "stale"

/** Coverage for signing integration at the HTTP transport boundary. */
class SigningApiTransportTest {
    /** Verifies the documented unsigned development pass-through leaves the request unchanged. */
    @Test
    fun `execute passes the request through unchanged without a credential`() {
        var captured: ApiHttpRequest? = null
        val transport = SigningApiTransport(
            credentialProvider = provider(packagedCredential = null),
            delegate = ApiTransport { request ->
                captured = request
                ApiHttpResponse(TEST_STATUS, ByteArray(0))
            },
            unixSeconds = { GOLDEN_TIMESTAMP },
            nonceFactory = { GOLDEN_NONCE },
        )
        val request = request(headers = mapOf(CUSTOM_HEADER to CUSTOM_HEADER_VALUE))

        val response = transport.execute(request)

        assertEquals(TEST_STATUS, response.statusCode)
        assertEquals(mapOf(CUSTOM_HEADER to CUSTOM_HEADER_VALUE), captured?.headers)
        assertArrayEquals(goldenBody(), captured?.body ?: ByteArray(0))
    }

    /** Verifies the golden wire headers when signing a root-path request with a query string. */
    @Test
    fun `execute signs the exact body and root path while excluding the query string`() {
        var captured: ApiHttpRequest? = null
        val transport = signedTransport { request ->
            captured = request
            ApiHttpResponse(TEST_STATUS, ByteArray(0))
        }
        val request = request(
            url = "https://api.example.test/?ignored=true",
            headers = mapOf(CUSTOM_HEADER to CUSTOM_HEADER_VALUE),
        )

        transport.execute(request)

        assertEquals(CUSTOM_HEADER_VALUE, captured?.headers?.get(CUSTOM_HEADER))
        assertEquals(GOLDEN_KEY_ID, captured?.headers?.get("x-api-key-id"))
        assertEquals(GOLDEN_TIMESTAMP.toString(), captured?.headers?.get("x-api-timestamp"))
        assertEquals(GOLDEN_NONCE, captured?.headers?.get(API_NONCE_HEADER))
        assertEquals(GOLDEN_SIGNATURE, captured?.headers?.get(API_SIGNATURE_HEADER))
    }

    /** Verifies that URI paths other than the root are the exact canonical signing path. */
    @Test
    fun `execute signs the absolute uri path rather than the full url`() {
        var captured: ApiHttpRequest? = null
        val transport = signedTransport { request ->
            captured = request
            ApiHttpResponse(TEST_STATUS, ByteArray(0))
        }

        transport.execute(request(url = "https://api.example.test/graphql?ignored=true"))

        assertEquals(GRAPHQL_SIGNATURE, captured?.headers?.get(API_SIGNATURE_HEADER))
    }

    /** Verifies signed headers replace stale caller values instead of duplicating them. */
    @Test
    fun `execute replaces stale signing headers and preserves unrelated headers`() {
        var captured: ApiHttpRequest? = null
        val transport = signedTransport { request ->
            captured = request
            ApiHttpResponse(TEST_STATUS, ByteArray(0))
        }
        val staleHeaders = mapOf(
            "X-Api-Signature" to STALE_HEADER_VALUE,
            "X-API-NONCE" to STALE_HEADER_VALUE,
            CUSTOM_HEADER to CUSTOM_HEADER_VALUE,
        )

        transport.execute(request(headers = staleHeaders))

        assertEquals(GOLDEN_SIGNATURE, captured?.headers?.get(API_SIGNATURE_HEADER))
        assertEquals(GOLDEN_NONCE, captured?.headers?.get(API_NONCE_HEADER))
        assertEquals(CUSTOM_HEADER_VALUE, captured?.headers?.get(CUSTOM_HEADER))
        assertFalse(captured?.headers?.values?.contains(STALE_HEADER_VALUE) == true)
    }

    /** Verifies caller mutation of the original body array cannot alter the signed wire bytes. */
    @Test
    fun `execute signs the immutable body snapshot copied at request construction`() {
        var captured: ApiHttpRequest? = null
        val transport = signedTransport { request ->
            captured = request
            ApiHttpResponse(TEST_STATUS, ByteArray(0))
        }
        val mutableBody = goldenBody()
        val request = request(body = mutableBody)
        mutableBody[0] = 'X'.code.toByte()

        transport.execute(request)

        assertArrayEquals(goldenBody(), captured?.body ?: ByteArray(0))
        assertEquals(GOLDEN_SIGNATURE, captured?.headers?.get(API_SIGNATURE_HEADER))
    }

    private fun signedTransport(delegate: ApiTransport): SigningApiTransport = SigningApiTransport(
        credentialProvider = provider(packagedCredential = "$GOLDEN_KEY_ID:$GOLDEN_SECRET"),
        delegate = delegate,
        unixSeconds = { GOLDEN_TIMESTAMP },
        nonceFactory = { GOLDEN_NONCE },
    )

    private fun provider(packagedCredential: String?): ApiSigningCredentialProvider =
        ApiSigningCredentialProvider(
            packagedAssetReader = { packagedCredential },
            environment = { null },
        )

    private fun request(
        url: String = "https://api.example.test/",
        body: ByteArray = goldenBody(),
        headers: Map<String, String> = emptyMap(),
    ): ApiHttpRequest = ApiHttpRequest(
        method = "POST",
        uri = URI.create(url),
        body = body,
        headers = headers,
    )

    private fun goldenBody(): ByteArray =
        "{\"query\":\"{ starter { generatedAt } }\"}".toByteArray(Charsets.UTF_8)
}
