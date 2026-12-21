package com.tanah.daily929.dev.network

/**
 * The status and exact response bytes read from an API HTTP exchange.
 *
 * @property statusCode HTTP response status code.
 */
class ApiHttpResponse(
    val statusCode: Int,
    body: ByteArray,
) {
    private val bodyBytes = body.copyOf()

    /** Exact response-body bytes returned by the server. */
    val body: ByteArray
        get() = bodyBytes.copyOf()
}
