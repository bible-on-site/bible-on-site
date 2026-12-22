package com.tanah.daily929.dev.composition

import com.tanah.daily929.dev.config.LayeredAppConfiguration
import com.tanah.daily929.dev.diagnostics.DiagnosticLogger
import com.tanah.daily929.dev.network.ApiHttpRequest
import com.tanah.daily929.dev.network.ApiTransport
import com.tanah.daily929.dev.network.GraphQLOperationClient
import com.tanah.daily929.dev.network.ReaderGraphQLService
import java.net.URI
import java.net.URISyntaxException

/**
 * Host-testable composition boundary for the reader GraphQL contract.
 *
 * Creation resolves the layered endpoint once for the created client, matching
 * the MAUI lazy-client lifetime. Environment overrides may continue to change
 * afterwards, but an existing service keeps the endpoint it was created with.
 */
class ReaderGraphQLServiceFactory(
    private val configuration: LayeredAppConfiguration,
    private val transport: ApiTransport,
    private val diagnosticLogger: DiagnosticLogger = DiagnosticLogger.NO_OP,
) {
    /** Creates the reader service above the injected signing/pass-through transport. */
    fun create(): ReaderGraphQLService {
        val endpoint = GraphQLEndpointParser.parse(configuration.apiUrl())
        return ReaderGraphQLService(
            operationClient = GraphQLOperationClient(
                endpoint = endpoint,
                transport = transport,
            ),
            diagnosticLogger = diagnosticLogger,
        )
    }
}

/** Parser for deployment-supplied GraphQL endpoint configuration. */
internal object GraphQLEndpointParser {
    /**
     * Parses [apiUrl] using the same absolute HTTP(S), host, user-info, and
     * fragment boundaries enforced for API requests. The direct exception
     * message never copies the raw endpoint; the platform parse failure stays
     * chained as the cause for deployment debugging.
     */
    fun parse(apiUrl: String): URI {
        val uri = try {
            URI(apiUrl)
        } catch (error: URISyntaxException) {
            throw IllegalArgumentException("GraphQL endpoint is not a valid URI: ${error.reason}", error)
        }
        return ApiHttpRequest.validateHttpUri(uri)
    }
}
