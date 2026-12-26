package com.tanah.daily929.dev.network

import com.tanah.daily929.dev.contract.ApiRequestSigner
import java.util.UUID

/**
 * API transport decorator implementing the MAUI signing boundary.
 *
 * When no credential is packaged the request passes through unchanged. When a
 * credential exists, the exact request body and URI path are signed, the query
 * string is excluded exactly like .NET `AbsolutePath`, and the four canonical
 * `x-api-*` headers replace any caller-supplied stale values before the
 * request reaches the delegate transport.
 */
class SigningApiTransport(
    private val credentialProvider: ApiSigningCredentialProvider,
    private val delegate: ApiTransport,
    private val unixSeconds: () -> Long = { System.currentTimeMillis() / MILLIS_PER_SECOND },
    private val nonceFactory: () -> String = { UUID.randomUUID().toString().replace("-", "") },
) : ApiTransport {
    /** Signs [request] when possible and executes it through the delegate transport. */
    override fun execute(request: ApiHttpRequest): ApiHttpResponse = delegate.execute(signedRequest(request))

    /** Cancellation-aware form used by typed operations that carry an end-to-end budget. */
    override fun execute(request: ApiHttpRequest, isCancelled: () -> Boolean): ApiHttpResponse =
        delegate.execute(signedRequest(request), isCancelled)

    private fun signedRequest(request: ApiHttpRequest): ApiHttpRequest {
        val credential = credentialProvider.resolve() ?: return request
        val path = request.uri.rawPath?.takeUnless(String::isEmpty) ?: "/"
        val input = ApiRequestSigner.SigningInput(
            method = request.method,
            path = path,
            unixTimestamp = unixSeconds(),
            nonce = nonceFactory(),
            body = request.body,
        )
        val signedHeaders = ApiRequestSigner.sign(credential, input).asHeaderMap()
        val signedHeaderNames = signedHeaders.keys.mapTo(mutableSetOf()) { name -> name.lowercase() }
        val preservedHeaders = request.headers.filterKeys { name -> name.lowercase() !in signedHeaderNames }
        return request.withHeaders(preservedHeaders + signedHeaders)
    }

    private companion object {
        private const val MILLIS_PER_SECOND = 1_000
    }
}
