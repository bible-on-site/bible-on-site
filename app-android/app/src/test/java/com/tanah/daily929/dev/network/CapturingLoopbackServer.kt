package com.tanah.daily929.dev.network

import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import java.net.InetSocketAddress

internal const val LOOPBACK_SERVER_STATUS = 202
internal const val LOOPBACK_SERVER_RESPONSE = "{\"ok\":true}"
internal const val LOOPBACK_SERVER_PATH = "/graphql"

internal class CapturingLoopbackServer(
    private val status: Int = LOOPBACK_SERVER_STATUS,
    private val responseText: String = LOOPBACK_SERVER_RESPONSE,
) : AutoCloseable {
    // Keep the bind literal inline so static analysis can prove this test server is loopback-only.
    private val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
    private var capturedBody = ByteArray(0)

    val origin: String
        get() = "http://${server.address.address.hostAddress}:${server.address.port}"

    var method: String? = null
        private set
    var path: String? = null
        private set
    var query: String? = null
        private set

    val body: ByteArray
        get() = capturedBody.copyOf()

    init {
        server.createContext(LOOPBACK_SERVER_PATH) { exchange -> capture(exchange) }
        server.start()
    }

    /** Returns one captured request header using the platform's case-insensitive header map. */
    fun firstHeader(name: String): String? = serverHeaders[name]?.firstOrNull()

    private var serverHeaders = emptyMap<String, List<String>>()

    private fun capture(exchange: HttpExchange) {
        method = exchange.requestMethod
        path = exchange.requestURI.path
        query = exchange.requestURI.rawQuery
        serverHeaders = exchange.requestHeaders.mapKeys { (name, _) -> name.lowercase() }
        capturedBody = exchange.requestBody.use { input -> input.readBytes() }
        val response = responseText.toByteArray(Charsets.UTF_8)
        exchange.sendResponseHeaders(status, response.size.toLong())
        exchange.responseBody.use { output -> output.write(response) }
    }

    override fun close() {
        server.stop(0)
    }
}
