package com.tanah.daily929.dev.network

import java.net.URI
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

private const val VALID_METHOD = "POST"
private const val VALID_URL = "https://api.example.test/"
private const val VALID_STATUS = 200
private const val NEGATIVE_TIMEOUT = -1
private const val TEST_HEADER = "x-test"
private const val RESPONSE_BODY = "response"

/** Coverage for immutable HTTP request and response value boundaries. */
class ApiHttpRequestTest {
    /** Verifies validation of malformed methods and negative timeouts. */
    @Test
    fun `request rejects malformed methods and negative timeouts`() {
        assertThrows(IllegalArgumentException::class.java) {
            ApiHttpRequest(method = "", uri = validUri())
        }
        assertThrows(IllegalArgumentException::class.java) {
            ApiHttpRequest(method = "PO ST", uri = validUri())
        }
        assertThrows(IllegalArgumentException::class.java) {
            ApiHttpRequest(
                method = VALID_METHOD,
                uri = validUri(),
                timeouts = ApiHttpRequest.ApiHttpTimeouts(connectTimeoutMillis = NEGATIVE_TIMEOUT),
            )
        }
        assertThrows(IllegalArgumentException::class.java) {
            ApiHttpRequest(
                method = VALID_METHOD,
                uri = validUri(),
                timeouts = ApiHttpRequest.ApiHttpTimeouts(readTimeoutMillis = NEGATIVE_TIMEOUT),
            )
        }
        assertThrows(IllegalArgumentException::class.java) {
            ApiHttpRequest(
                method = VALID_METHOD,
                uri = validUri(),
                timeouts = ApiHttpRequest.ApiHttpTimeouts(totalTimeoutMillis = NEGATIVE_TIMEOUT),
            )
        }
    }

    /** Verifies validation of URI shape at the trust boundary before any network use. */
    @Test
    fun `request rejects relative non-http hostless credentialed and fragment uris`() {
        val invalidUris = listOf(
            URI.create(""),
            URI.create("ftp://api.example.test/"),
            URI.create("https:///path"),
            URI.create("https://user@api.example.test/"),
            URI.create("https://api.example.test/#fragment"),
        )

        for (uri in invalidUris) {
            assertThrows(uri.toString(), IllegalArgumentException::class.java) {
                ApiHttpRequest(method = VALID_METHOD, uri = uri)
            }
        }
    }

    /** Verifies construction-time defensive copies of the body and header map. */
    @Test
    fun `request copies mutable body and header inputs`() {
        val body = "body".toByteArray(Charsets.UTF_8)
        val headers = mutableMapOf(TEST_HEADER to "one")
        val request = ApiHttpRequest(method = VALID_METHOD, uri = validUri(), body = body, headers = headers)
        body[0] = 'X'.code.toByte()
        headers[TEST_HEADER] = "two"

        assertArrayEquals("body".toByteArray(Charsets.UTF_8), request.body)
        assertEquals(mapOf(TEST_HEADER to "one"), request.headers)
    }

    /** Verifies response-body reads cannot mutate the stored bytes. */
    @Test
    fun `response copies mutable body input and every read`() {
        val body = RESPONSE_BODY.toByteArray(Charsets.UTF_8)
        val response = ApiHttpResponse(VALID_STATUS, body)
        body[0] = 'X'.code.toByte()
        assertEquals(RESPONSE_BODY, response.body.toString(Charsets.UTF_8))

        val exposed = response.body
        exposed[0] = 'X'.code.toByte()
        assertEquals(RESPONSE_BODY, response.body.toString(Charsets.UTF_8))
    }

    private fun validUri(): URI = URI.create(VALID_URL)
}
