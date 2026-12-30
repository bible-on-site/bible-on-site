package com.tanah.daily929.dev.network

import java.net.URI
import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerializationException
import kotlinx.serialization.Serializable
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonEncoder
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.intOrNull

/** Empty variable payload for operations whose GraphQL document declares no variables. */
@Serializable
class GraphQLNoVariables

/**
 * A typed GraphQL operation: one document, one variables shape, and one typed
 * response-data shape. Concrete operation types carry no transport behavior.
 */
interface GraphQLOperation<Variables, ResponseData> {
    /** GraphQL operation name sent in the POST envelope. */
    val operationName: String

    /** GraphQL document exactly as it is sent. */
    val query: String

    /** Typed operation variables. */
    val variables: Variables

    /** Reflection-free variables serializer used for the exact request bytes. */
    val variablesSerializer: KSerializer<Variables>

    /** Reflection-free response-data deserializer used at the typed boundary. */
    val responseDataDeserializer: KSerializer<ResponseData>

    /** End-to-end budget of this operation's blocking transport exchange. */
    val timeoutMillis: Int
        get() = ApiHttpRequest.DEFAULT_TIMEOUT_MILLIS
}

/** JSON settings shared by GraphQL request construction and response decoding. */
object GraphQLJson {
    /** Strict deterministic JSON with additive server fields ignored and absent null input omitted. */
    val format: Json = Json {
        ignoreUnknownKeys = true
        explicitNulls = false
    }

    /** Recursively sorts object keys so the signed body bytes are deterministic. */
    fun canonical(element: JsonElement): JsonElement = when (element) {
        is JsonObject -> JsonObject(
            element.entries.sortedBy { (key, _) -> key }.associate { (key, value) ->
                key to canonical(value)
            },
        )
        is JsonArray -> JsonArray(element.map(::canonical))
        else -> element
    }
}

/**
 * Deterministic request construction for typed operations. The returned body
 * bytes are the exact immutable bytes the signing transport canonicalizes and
 * the platform transport sends.
 */
object GraphQLRequestFactory {
    /** JSON media type sent for both content negotiation headers. */
    const val JSON_MEDIA_TYPE = "application/json"

    /** Builds the canonical UTF-8 GraphQL POST body for [operation]. */
    fun <Variables, ResponseData> makeBody(
        operation: GraphQLOperation<Variables, ResponseData>,
        json: Json = GraphQLJson.format,
    ): ByteArray {
        val variables = json.encodeToJsonElement(operation.variablesSerializer, operation.variables)
        val payload = JsonObject(
            mapOf(
                "operationName" to JsonPrimitive(operation.operationName),
                "query" to JsonPrimitive(operation.query),
                "variables" to variables,
            ),
        )
        return GraphQLJson.canonical(payload).toString().toByteArray(Charsets.UTF_8)
    }

    /** Builds the immutable HTTP POST input for [operation] against [endpoint]. */
    fun <Variables, ResponseData> makeRequest(
        operation: GraphQLOperation<Variables, ResponseData>,
        endpoint: URI,
        json: Json = GraphQLJson.format,
    ): ApiHttpRequest = ApiHttpRequest(
        method = "POST",
        uri = endpoint,
        body = makeBody(operation, json),
        headers = mapOf(
            "Accept" to JSON_MEDIA_TYPE,
            "Content-Type" to JSON_MEDIA_TYPE,
        ),
        timeouts = ApiHttpRequest.ApiHttpTimeouts(
            connectTimeoutMillis = operation.timeoutMillis,
            readTimeoutMillis = operation.timeoutMillis,
            totalTimeoutMillis = operation.timeoutMillis,
        ),
    )
}

/** GraphQL response envelope whose `data` payload remains statically typed. */
@Serializable
data class GraphQLResponseEnvelope<ResponseData>(
    /** Typed response data, absent when the server returned only errors or an invalid shape. */
    val data: ResponseData? = null,
    /** GraphQL error entries returned by the server. */
    val errors: List<GraphQLError>? = null,
)

/** One GraphQL error entry, preserving machine-readable extensions without typing them as response data. */
@Serializable
data class GraphQLError(
    /** Server-supplied error message. */
    val message: String,
    /** Optional source locations attached to the error. */
    val locations: List<GraphQLErrorLocation>? = null,
    /** Optional response path containing field names and list indexes. */
    val path: List<GraphQLResponsePathElement>? = null,
    /** Optional machine-readable extension tree. */
    val extensions: Map<String, JsonElement>? = null,
)

/** One source location attached to a GraphQL error. */
@Serializable
data class GraphQLErrorLocation(
    /** 1-based GraphQL document line. */
    val line: Int,
    /** 1-based GraphQL document column. */
    val column: Int,
)

/** One typed element in a GraphQL response path. */
@Serializable(with = GraphQLResponsePathElementSerializer::class)
sealed interface GraphQLResponsePathElement {
    /** A named object-field path segment. */
    data class Field(
        /** GraphQL response field name. */
        val name: String,
    ) : GraphQLResponsePathElement

    /** A zero-based list-index path segment. */
    data class Index(
        /** GraphQL response list index. */
        val position: Int,
    ) : GraphQLResponsePathElement
}

/** JSON primitive serializer for GraphQL response-path segments. */
object GraphQLResponsePathElementSerializer : KSerializer<GraphQLResponsePathElement> {
    override val descriptor: SerialDescriptor = JsonElement.serializer().descriptor

    override fun deserialize(decoder: Decoder): GraphQLResponsePathElement {
        val jsonDecoder = decoder as? JsonDecoder
            ?: throw SerializationException("GraphQL response paths require JSON decoding")
        return when (val element = jsonDecoder.decodeJsonElement()) {
            is JsonPrimitive -> decodePrimitive(element)
            else -> throw SerializationException("GraphQL response path elements must be primitives")
        }
    }

    override fun serialize(encoder: Encoder, value: GraphQLResponsePathElement) {
        val jsonEncoder = encoder as? JsonEncoder
            ?: throw SerializationException("GraphQL response paths require JSON encoding")
        val element = when (value) {
            is GraphQLResponsePathElement.Field -> JsonPrimitive(value.name)
            is GraphQLResponsePathElement.Index -> JsonPrimitive(value.position)
        }
        jsonEncoder.encodeJsonElement(element)
    }

    private fun decodePrimitive(element: JsonPrimitive): GraphQLResponsePathElement {
        if (element.isString) {
            return GraphQLResponsePathElement.Field(element.content)
        }
        val position = element.intOrNull
            ?: throw SerializationException("GraphQL response path indexes must be integers")
        return GraphQLResponsePathElement.Index(position)
    }
}

/**
 * Failure mapping at the typed-operation boundary. Transport `IOException`s
 * deliberately propagate unchanged; these cases cover HTTP, GraphQL, and
 * response-shape failures.
 */
sealed class GraphQLOperationException(message: String, cause: Throwable? = null) : Exception(message, cause) {
    /** The HTTP exchange completed with a non-success status before GraphQL decoding. */
    data class HttpStatus(
        /** HTTP response status code. */
        val statusCode: Int,
    ) : GraphQLOperationException("GraphQL HTTP status $statusCode")

    /** The server returned one or more GraphQL errors. */
    data class GraphQLErrors(
        /** Decoded GraphQL error entries. */
        val errors: List<GraphQLError>,
    ) : GraphQLOperationException("GraphQL response contains errors")

    /** The server returned neither GraphQL errors nor response data. */
    class MissingData : GraphQLOperationException("GraphQL response data is missing")

    /** The response bytes did not match the typed GraphQL response shape. */
    data class MalformedResponse(
        /** Serializer failure detail without response-body content. */
        val reason: String,
        /** Original serializer failure retained as the exception cause. */
        val decodeFailure: Throwable,
    ) : GraphQLOperationException("Malformed GraphQL response: $reason", decodeFailure)
}

/**
 * Thin typed boundary above the signing transport. Feature services decide
 * their own degradation policy; this boundary never turns GraphQL errors into
 * successful empty data. The underlying transport is blocking, so callers are
 * responsible for scheduling execution off the main thread.
 */
class GraphQLOperationClient(
    private val endpoint: URI,
    private val transport: ApiTransport,
    private val json: Json = GraphQLJson.format,
) {
    /** Executes [operation] and returns its typed response-data payload. */
    fun <Variables, ResponseData> execute(operation: GraphQLOperation<Variables, ResponseData>): ResponseData =
        execute(operation) { false }

    /**
     * Executes [operation] while forwarding caller cancellation to the
     * transport. Cancellation is a resource-release signal; decoding failure
     * policy is unchanged.
     */
    fun <Variables, ResponseData> execute(
        operation: GraphQLOperation<Variables, ResponseData>,
        isCancelled: () -> Boolean,
    ): ResponseData {
        val request = GraphQLRequestFactory.makeRequest(
            operation = operation,
            endpoint = endpoint,
            json = json,
        )
        return decodeResponse(operation, transport.execute(request, isCancelled))
    }

    private fun <Variables, ResponseData> decodeResponse(
        operation: GraphQLOperation<Variables, ResponseData>,
        response: ApiHttpResponse,
    ): ResponseData {
        if (response.statusCode !in HTTP_SUCCESS_MIN..HTTP_SUCCESS_MAX) {
            throw GraphQLOperationException.HttpStatus(response.statusCode)
        }
        val envelope = try {
            json.decodeFromString(
                GraphQLResponseEnvelope.serializer(operation.responseDataDeserializer),
                response.body.toString(Charsets.UTF_8),
            )
        } catch (error: SerializationException) {
            throw GraphQLOperationException.MalformedResponse(
                error.message ?: error.javaClass.simpleName.orEmpty(),
                error,
            )
        }
        return unwrapEnvelope(envelope)
    }

    private fun <ResponseData> unwrapEnvelope(
        envelope: GraphQLResponseEnvelope<ResponseData>,
    ): ResponseData {
        val errors = envelope.errors
        if (!errors.isNullOrEmpty()) {
            throw GraphQLOperationException.GraphQLErrors(errors)
        }
        return envelope.data ?: throw GraphQLOperationException.MissingData()
    }

    private companion object {
        private const val HTTP_SUCCESS_MIN = 200
        private const val HTTP_SUCCESS_MAX = 299
    }
}
