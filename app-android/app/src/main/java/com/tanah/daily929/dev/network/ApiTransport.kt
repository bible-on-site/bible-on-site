package com.tanah.daily929.dev.network

import java.io.IOException

/** Executes one blocking HTTP exchange. Callers are responsible for using a background thread. */
fun interface ApiTransport {
    /**
     * Executes [request].
     *
     * @throws IOException when the network exchange or response-body read fails.
     */
    @Throws(IOException::class)
    fun execute(request: ApiHttpRequest): ApiHttpResponse
}
