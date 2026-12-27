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

    /**
     * Executes [request] while observing caller cancellation. Transports that
     * cannot abort an exchange may fall back to the uncancelled blocking call;
     * the platform transport overrides this hook and aborts its connection.
     * The default keeps existing lightweight transport fakes source-compatible.
     */
    @Throws(IOException::class)
    fun execute(request: ApiHttpRequest, isCancelled: () -> Boolean): ApiHttpResponse = execute(request)
}
