import Foundation

#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// Errors raised before a request can be canonicalized byte-exactly.
public enum ApiRequestSigningTransportError: Error, Equatable {
    case unreadableBodyStream
}

/// URLSession edge for the shared API-signing contract. Credential absence is
/// a deliberate unsigned pass-through so development builds keep working.
public actor ApiSignedURLSessionTransport: GraphQLHTTPTransport {
    public typealias CredentialResolver = @Sendable () async -> ApiSigningCredential?
    public typealias UnixTimestampProvider = @Sendable () -> Int64
    public typealias NonceFactory = @Sendable () -> String

    private let session: URLSession
    private let credentialResolver: CredentialResolver
    private let unixTimestamp: UnixTimestampProvider
    private let nonceFactory: NonceFactory
    private var credentialTask: Task<ApiSigningCredential?, Never>?

    public init(
        session: URLSession = .shared,
        credentialResolver: @escaping CredentialResolver,
        unixTimestamp: @escaping UnixTimestampProvider = {
            Int64(Date().timeIntervalSince1970)
        },
        nonceFactory: @escaping NonceFactory = {
            UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()
        }
    ) {
        self.session = session
        self.credentialResolver = credentialResolver
        self.unixTimestamp = unixTimestamp
        self.nonceFactory = nonceFactory
    }

    /// Sends one request through the injected session after applying the
    /// signing transform. Response handling stays with URLSession.
    public nonisolated func data(for request: URLRequest) async throws -> (Data, URLResponse) {
        let signed = try await signedRequest(from: request)
        return try await session.data(for: signed)
    }

    /// Returns the exact request URLSession must send. This pure transform is
    /// deterministic under an injected clock and nonce and is the unit-test
    /// boundary; `data(for:)` is the thin runtime edge around it. Body streams
    /// become in-memory bodies because the signature covers their exact bytes.
    public nonisolated func signedRequest(from request: URLRequest) async throws -> URLRequest {
        guard let credential = await resolveCredential() else {
            return request
        }

        let body = try Self.bodyData(from: request)
        let timestamp = unixTimestamp()
        let nonce = nonceFactory()
        let signatureInput = ApiRequestSigner.Request(
            method: request.httpMethod ?? "GET",
            path: Self.canonicalPath(for: request.url),
            unixTimestamp: timestamp,
            nonce: nonce,
            body: body
        )
        let signature = ApiRequestSigner.sign(request: signatureInput, credential: credential)

        var signed = request
        if request.httpBodyStream != nil {
            // Assigning httpBody clears the mutually exclusive body stream.
            signed.httpBody = body
        }
        signed.setValue(credential.keyID, forHTTPHeaderField: ApiRequestSigner.keyIDHeader)
        signed.setValue(String(timestamp), forHTTPHeaderField: ApiRequestSigner.timestampHeader)
        signed.setValue(nonce, forHTTPHeaderField: ApiRequestSigner.nonceHeader)
        signed.setValue(signature, forHTTPHeaderField: ApiRequestSigner.signatureHeader)
        return signed
    }

    private func resolveCredential() async -> ApiSigningCredential? {
        if let credentialTask {
            return await credentialTask.value
        }
        let resolver = credentialResolver
        let task: Task<ApiSigningCredential?, Never> = Task.detached {
            await resolver()
        }
        credentialTask = task
        return await task.value
    }

    private static func canonicalPath(for url: URL?) -> String {
        guard let url,
            let components = URLComponents(url: url, resolvingAgainstBaseURL: false)
        else {
            return "/"
        }
        // Uri.AbsolutePath decodes percent-encoded unreserved characters before
        // compacting dot segments. Do this in-process instead of relying on
        // URL.standardized, whose empty-segment behavior has changed across OSes.
        let decodedPath = Self.decodingPercentEncodedUnreservedCharacters(
            in: components.percentEncodedPath
        )
        return Self.compactingDotSegments(in: decodedPath)
    }

    private static func compactingDotSegments(in path: String) -> String {
        guard !path.isEmpty else {
            return "/"
        }

        var segments = path.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
        if segments.first?.isEmpty == true {
            segments.removeFirst()
        }

        var output = [String]()
        var forceTrailingSlash = false
        for (index, segment) in segments.enumerated() {
            let isLast = index == segments.count - 1
            if segment == "." {
                forceTrailingSlash = forceTrailingSlash || isLast
                continue
            }
            if segment == ".." {
                if !output.isEmpty {
                    output.removeLast()
                }
                forceTrailingSlash = forceTrailingSlash || isLast
                continue
            }
            output.append(segment)
        }

        var canonical = "/" + output.joined(separator: "/")
        if forceTrailingSlash, !output.isEmpty {
            canonical += "/"
        }
        return canonical
    }

    /// Matches Uri.AbsolutePath canonicalization: percent-encoded unreserved
    /// ASCII characters are decoded while reserved escapes keep their bytes.
    private static func decodingPercentEncodedUnreservedCharacters(in path: String) -> String {
        let unreserved = Set("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")
        let characters = Array(path)
        var output = String()
        var index = 0
        while index < characters.count {
            guard characters[index] == "%",
                index + 2 < characters.count,
                let high = hexValue(characters[index + 1]),
                let low = hexValue(characters[index + 2])
            else {
                output.append(characters[index])
                index += 1
                continue
            }

            let value = high * 16 + low
            let character = Character(UnicodeScalar(value))
            if unreserved.contains(character) {
                output.append(character)
            } else {
                output.append(characters[index])
                output.append(characters[index + 1])
                output.append(characters[index + 2])
            }
            index += 3
        }
        return output
    }

    private static func hexValue(_ character: Character) -> UInt8? {
        guard let ascii = character.asciiValue else {
            return nil
        }
        switch ascii {
        case 48...57:
            return ascii - 48
        case 65...70:
            return ascii - 55
        case 97...102:
            return ascii - 87
        default:
            return nil
        }
    }

    private static func bodyData(from request: URLRequest) throws -> Data {
        if let body = request.httpBody {
            return body
        }
        guard let stream = request.httpBodyStream else {
            return Data()
        }
        return try readAll(stream)
    }

    private static func readAll(_ stream: InputStream) throws -> Data {
        if stream.streamStatus == .notOpen {
            stream.open()
        }
        defer {
            stream.close()
        }

        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 32 * 1024)
        while true {
            let count = stream.read(&buffer, maxLength: buffer.count)
            if count > 0 {
                data.append(contentsOf: buffer[..<count])
            } else if count == 0 {
                return data
            } else {
                throw ApiRequestSigningTransportError.unreadableBodyStream
            }
        }
    }
}
