package com.tanah.daily929.dev.network

import java.net.URI

/**
 * One immutable HTTP request input for the native API transport layer.
 *
 * The body is copied because request-signing must cover exactly the bytes that
 * are later placed on the wire, even if the caller reuses its original array.
 *
 * @property method HTTP method exactly as it will be sent.
 * @property uri absolute HTTP(S) request URI. User info and fragments are rejected because
 * they cannot participate in the signed API wire contract.
 * @property connectTimeoutMillis connect timeout in milliseconds; zero uses the platform infinite timeout.
 * @property readTimeoutMillis read timeout in milliseconds; zero uses the platform infinite timeout.
 * @property totalTimeoutMillis end-to-end exchange budget in milliseconds; zero disables the total budget.
 *   Unlike the inactivity-based connect/read timeouts, this covers connect, request upload,
 *   response waiting and response-body download together.
 */
class ApiHttpRequest(
    val method: String,
    val uri: URI,
    body: ByteArray = ByteArray(0),
    headers: Map<String, String> = emptyMap(),
    timeouts: ApiHttpTimeouts = ApiHttpTimeouts(),
) {
    /** The timeout budget triple of the exchange — grouped because the transport always reads them together. */
    data class ApiHttpTimeouts(
        /** Connect timeout in milliseconds; zero uses the platform infinite timeout. */
        val connectTimeoutMillis: Int = DEFAULT_TIMEOUT_MILLIS,
        /** Read timeout in milliseconds; zero uses the platform infinite timeout. */
        val readTimeoutMillis: Int = DEFAULT_TIMEOUT_MILLIS,
        /**
         * End-to-end exchange budget in milliseconds; zero disables the total budget.
         * Unlike the inactivity-based connect/read timeouts, this covers connect, request upload,
         * response waiting and response-body download together.
         */
        val totalTimeoutMillis: Int = 0,
    ) {
        init {
            require(connectTimeoutMillis >= 0) { "connect timeout must not be negative" }
            require(readTimeoutMillis >= 0) { "read timeout must not be negative" }
            require(totalTimeoutMillis >= 0) { "total timeout must not be negative" }
        }
    }

    /** Connect timeout in milliseconds; zero uses the platform infinite timeout. */
    val connectTimeoutMillis: Int = timeouts.connectTimeoutMillis

    /** Read timeout in milliseconds; zero uses the platform infinite timeout. */
    val readTimeoutMillis: Int = timeouts.readTimeoutMillis

    /** End-to-end exchange budget in milliseconds; zero disables the total budget. */
    val totalTimeoutMillis: Int = timeouts.totalTimeoutMillis

    private val bodyBytes = body.copyOf()

    /** Exact request-body bytes covered by API request signing. */
    val body: ByteArray
        get() = bodyBytes.copyOf()

    /** Immutable request headers supplied by the caller before signing. */
    val headers: Map<String, String> = headers.toMap()

    init {
        require(method.isNotBlank()) { "HTTP method must not be blank" }
        require(method.none(Char::isWhitespace)) { "HTTP method must not contain whitespace" }
        validateHttpUri(uri)
    }

    /** Returns the same request with [newHeaders], preserving every other wire input. */
    fun withHeaders(newHeaders: Map<String, String>): ApiHttpRequest = ApiHttpRequest(
        method = method,
        uri = uri,
        body = bodyBytes,
        headers = newHeaders,
        timeouts = ApiHttpTimeouts(connectTimeoutMillis, readTimeoutMillis, totalTimeoutMillis),
    )

    /** Shared request-input constants. */
    companion object {
        /** Conservative default for API calls whose callers do not specify a tighter budget. */
        const val DEFAULT_TIMEOUT_MILLIS = 5_000

        /**
         * Validates the absolute HTTP(S), host, user-info, and fragment boundaries
         * every API wire request enforces. Configuration parsers use the same
         * boundary so endpoint validation cannot drift from execution.
         */
        internal fun validateHttpUri(uri: URI): URI {
            require(uri.isAbsolute) { "request URI must be absolute" }
            require(uri.scheme?.lowercase() in HTTP_SCHEMES) { "request URI must use http or https" }
            require(!uri.host.isNullOrBlank()) { "request URI must include a host" }
            require(uri.userInfo == null) { "request URI must not contain user info" }
            require(uri.rawFragment == null) { "request URI must not contain a fragment" }
            return uri
        }

        private val HTTP_SCHEMES = setOf("http", "https")
    }
}
