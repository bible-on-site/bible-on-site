package com.tanah.daily929.dev.network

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
    /** Verifies validation of blank methods, whitespace-bearing methods, blank URLs, and negative timeouts. */
    @Test
    fun `request rejects malformed methods urls and negative timeouts`() {
        assertThrows(IllegalArgumentException::class.java) {
            ApiHttpRequest(method = "", url = VALID_URL)
        }
        assertThrows(IllegalArgumentException::class.java) {
            ApiHttpRequest(method = "PO ST", url = VALID_URL)
        }
        assertThrows(IllegalArgumentException::class.java) {
            ApiHttpRequest(method = VALID_METHOD, url = "")
        }
        assertThrows(IllegalArgumentException::class.java) {
            ApiHttpRequest(method = VALID_METHOD, url = VALID_URL, connectTimeoutMillis = NEGATIVE_TIMEOUT)
        }
        assertThrows(IllegalArgumentException::class.java) {
            ApiHttpRequest(method = VALID_METHOD, url = VALID_URL, readTimeoutMillis = NEGATIVE_TIMEOUT)
        }
    }

    /** Verifies construction-time defensive copies of the body and header map. */
    @Test
    fun `request copies mutable body and header inputs`() {
        val body = "body".toByteArray(Charsets.UTF_8)
        val headers = mutableMapOf(TEST_HEADER to "one")
        val request = ApiHttpRequest(method = VALID_METHOD, url = VALID_URL, body = body, headers = headers)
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
}
