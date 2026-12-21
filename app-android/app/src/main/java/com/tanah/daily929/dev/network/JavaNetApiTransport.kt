package com.tanah.daily929.dev.network

import java.net.HttpURLConnection
import java.net.URI

/**
 * Android-compatible HTTP transport backed by [HttpURLConnection].
 *
 * This intentionally uses the platform HTTP stack instead of introducing a
 * third-party client before the broader application architecture is chosen.
 * The transport is blocking; feature services must schedule it off the main
 * thread.
 */
class JavaNetApiTransport : ApiTransport {
    /** Executes the request and returns the response status plus exact body bytes. */
    override fun execute(request: ApiHttpRequest): ApiHttpResponse {
        val connection = URI(request.url).toURL().openConnection() as HttpURLConnection
        return try {
            connection.connectTimeout = request.connectTimeoutMillis
            connection.readTimeout = request.readTimeoutMillis
            connection.useCaches = false
            connection.requestMethod = request.method
            for ((name, value) in request.headers) {
                connection.setRequestProperty(name, value)
            }

            val body = request.body
            if (body.isNotEmpty()) {
                connection.doOutput = true
                connection.setFixedLengthStreamingMode(body.size)
                connection.outputStream.use { output -> output.write(body) }
            }

            val statusCode = connection.responseCode
            val responseStream = if (statusCode >= HTTP_ERROR_STATUS) {
                connection.errorStream
            } else {
                connection.inputStream
            }
            val responseBody = responseStream?.use { input -> input.readBytes() } ?: ByteArray(0)
            ApiHttpResponse(statusCode, responseBody)
        } finally {
            connection.disconnect()
        }
    }

    private companion object {
        private const val HTTP_ERROR_STATUS = 400
    }
}
