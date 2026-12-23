import Foundation

#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// Empty variable payload for operations whose GraphQL document declares no variables.
public struct GraphQLNoVariables: Encodable, Equatable, Sendable {
    public init() {}
}

/// A typed GraphQL operation: one document, one variables shape, and one typed
/// response-data shape. Concrete operation types carry no transport behavior.
public protocol GraphQLOperation {
    associatedtype Variables: Encodable
    associatedtype ResponseData: Decodable

    static var operationName: String { get }
    static var query: String { get }
    var variables: Variables { get }
}

public enum GraphQLJSON {
    public static func makeEncoder() -> JSONEncoder {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        return encoder
    }

    public static func makeDecoder() -> JSONDecoder {
        JSONDecoder()
    }
}

/// Deterministic request construction for typed operations. The body bytes are
/// the exact bytes the signing transport canonicalizes and sends.
public enum GraphQLRequestFactory {
    public static func makeBody<Operation: GraphQLOperation>(
        for operation: Operation,
        encoder: JSONEncoder = GraphQLJSON.makeEncoder()
    ) throws -> Data {
        try encoder.encode(
            RequestBody(
                query: Operation.query,
                operationName: Operation.operationName,
                variables: operation.variables
            )
        )
    }

    public static func makeURLRequest<Operation: GraphQLOperation>(
        for operation: Operation,
        endpoint: URL,
        encoder: JSONEncoder = GraphQLJSON.makeEncoder()
    ) throws -> URLRequest {
        var request = URLRequest(url: endpoint)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.httpBody = try makeBody(for: operation, encoder: encoder)
        return request
    }

    private struct RequestBody<Variables: Encodable>: Encodable {
        let query: String
        let operationName: String
        let variables: Variables
    }
}

public struct GraphQLResponseEnvelope<ResponseData: Decodable>: Decodable {
    public let data: ResponseData?
    public let errors: [GraphQLError]?
}

extension GraphQLResponseEnvelope: Equatable where ResponseData: Equatable {}

public struct GraphQLError: Decodable, Equatable, Sendable {
    public let message: String
    public let locations: [GraphQLErrorLocation]?
    public let path: [GraphQLResponsePathElement]?
    public let extensions: [String: GraphQLJSONValue]?
}

public struct GraphQLErrorLocation: Decodable, Equatable, Sendable {
    public let line: Int
    public let column: Int
}

public enum GraphQLResponsePathElement: Decodable, Equatable, Sendable {
    case field(String)
    case index(Int)

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if let index = try? container.decode(Int.self) {
            self = .index(index)
            return
        }
        self = .field(try container.decode(String.self))
    }
}

/// JSON value tree used only for GraphQL error extensions. Concrete response
/// fields remain statically typed instead of passing through this representation.
public enum GraphQLJSONValue: Codable, Equatable, Sendable {
    case null
    case bool(Bool)
    case integer(Int)
    case double(Double)
    case string(String)
    indirect case array([GraphQLJSONValue])
    indirect case object([String: GraphQLJSONValue])

    public init(from decoder: Decoder) throws {
        if let object = try? decoder.container(keyedBy: DynamicCodingKey.self) {
            var values = [String: GraphQLJSONValue]()
            for key in object.allKeys {
                values[key.stringValue] = try object.decode(GraphQLJSONValue.self, forKey: key)
            }
            self = .object(values)
            return
        }

        if var unkeyed = try? decoder.unkeyedContainer() {
            var values = [GraphQLJSONValue]()
            while !unkeyed.isAtEnd {
                values.append(try unkeyed.decode(GraphQLJSONValue.self))
            }
            self = .array(values)
            return
        }

        let container = try decoder.singleValueContainer()
        if container.decodeNil() {
            self = .null
        } else if let value = try? container.decode(Bool.self) {
            self = .bool(value)
        } else if let value = try? container.decode(Int.self) {
            self = .integer(value)
        } else if let value = try? container.decode(Double.self) {
            self = .double(value)
        } else {
            self = .string(try container.decode(String.self))
        }
    }

    public func encode(to encoder: Encoder) throws {
        switch self {
        case .null:
            var container = encoder.singleValueContainer()
            try container.encodeNil()
        case .bool(let value):
            var container = encoder.singleValueContainer()
            try container.encode(value)
        case .integer(let value):
            var container = encoder.singleValueContainer()
            try container.encode(value)
        case .double(let value):
            var container = encoder.singleValueContainer()
            try container.encode(value)
        case .string(let value):
            var container = encoder.singleValueContainer()
            try container.encode(value)
        case .array(let values):
            var container = encoder.unkeyedContainer()
            for value in values {
                try container.encode(value)
            }
        case .object(let values):
            var container = encoder.container(keyedBy: DynamicCodingKey.self)
            for (key, value) in values {
                try container.encode(value, forKey: DynamicCodingKey(key))
            }
        }
    }
}

private struct DynamicCodingKey: CodingKey {
    let stringValue: String
    let intValue: Int?

    init(_ stringValue: String) {
        self.stringValue = stringValue
        intValue = nil
    }

    init?(stringValue: String) {
        self.init(stringValue)
    }

    init?(intValue: Int) {
        stringValue = String(intValue)
        self.intValue = intValue
    }
}

/// Failure mapping at the typed-operation boundary. Transport errors thrown by
/// URLSession deliberately propagate unchanged; these cases cover HTTP,
/// GraphQL, and response-shape failures.
public enum GraphQLOperationError: Error, Equatable, Sendable {
    case invalidResponse
    case httpStatus(Int)
    case graphQLErrors([GraphQLError])
    case missingData
    case malformedResponse(String)
}

public protocol GraphQLHTTPTransport {
    func data(for request: URLRequest) async throws -> (Data, URLResponse)
}

extension ApiSignedURLSessionTransport: GraphQLHTTPTransport {}

/// Thin typed boundary above the signing transport. Feature services decide
/// their own degradation policy; this boundary never turns GraphQL errors into
/// successful empty data.
public struct GraphQLOperationClient {
    private let endpoint: URL
    private let transport: any GraphQLHTTPTransport
    private let encoder: JSONEncoder
    private let decoder: JSONDecoder

    public init(
        endpoint: URL,
        transport: any GraphQLHTTPTransport,
        encoder: JSONEncoder = GraphQLJSON.makeEncoder(),
        decoder: JSONDecoder = GraphQLJSON.makeDecoder()
    ) {
        self.endpoint = endpoint
        self.transport = transport
        self.encoder = encoder
        self.decoder = decoder
    }

    public func execute<Operation: GraphQLOperation>(_ operation: Operation) async throws -> Operation.ResponseData {
        let request = try GraphQLRequestFactory.makeURLRequest(
            for: operation,
            endpoint: endpoint,
            encoder: encoder
        )
        let (body, response) = try await transport.data(for: request)
        guard let httpResponse = response as? HTTPURLResponse else {
            throw GraphQLOperationError.invalidResponse
        }
        guard (200...299).contains(httpResponse.statusCode) else {
            throw GraphQLOperationError.httpStatus(httpResponse.statusCode)
        }

        do {
            let envelope = try decoder.decode(
                GraphQLResponseEnvelope<Operation.ResponseData>.self,
                from: body
            )
            if let errors = envelope.errors, !errors.isEmpty {
                throw GraphQLOperationError.graphQLErrors(errors)
            }
            guard let data = envelope.data else {
                throw GraphQLOperationError.missingData
            }
            return data
        } catch let error as GraphQLOperationError {
            throw error
        } catch {
            throw GraphQLOperationError.malformedResponse(String(describing: error))
        }
    }
}
