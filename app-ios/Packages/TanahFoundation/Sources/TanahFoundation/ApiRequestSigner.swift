import CryptoKit
import Foundation

/// Credential shape shared with the MAUI client and API verifier (#3066):
/// `key-id:secret`, with both sides trimmed before use.
public struct ApiSigningCredential: Equatable, Sendable {
    public let keyID: String
    public let secret: Data

    public init(keyID: String, secret: Data) {
        self.keyID = keyID
        self.secret = secret
    }

    public init?(rawValue: String?) {
        guard let rawValue else {
            return nil
        }
        let trimmed = rawValue.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let separator = trimmed.firstIndex(of: ":") else {
            return nil
        }
        let keyID = String(trimmed[..<separator])
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let secret = String(trimmed[trimmed.index(after: separator)...])
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard !keyID.isEmpty, !secret.isEmpty else {
            return nil
        }
        self.init(keyID: keyID, secret: Data(secret.utf8))
    }
}

/// Byte-exact API request-signing primitives shared with the MAUI client and
/// API verifier. The URLSession transport applies them at the runtime edge.
public enum ApiRequestSigner {
    public struct Request: Equatable, Sendable {
        public let method: String
        public let path: String
        public let unixTimestamp: Int64
        public let nonce: String
        public let body: Data

        public init(method: String, path: String, unixTimestamp: Int64, nonce: String, body: Data) {
            self.method = method
            self.path = path
            self.unixTimestamp = unixTimestamp
            self.nonce = nonce
            self.body = body
        }
    }

    public static let keyIDHeader = "x-api-key-id"
    public static let timestampHeader = "x-api-timestamp"
    public static let nonceHeader = "x-api-nonce"
    public static let signatureHeader = "x-api-signature"

    public static func canonicalString(keyID: String, request: Request) -> String {
        [
            "v1",
            keyID,
            request.method,
            request.path,
            String(request.unixTimestamp),
            request.nonce,
            sha256Hex(request.body)
        ].joined(separator: "\n")
    }

    public static func signature(secret: Data, canonicalString: String) -> String {
        let key = SymmetricKey(data: secret)
        let authentication = HMAC<SHA256>.authenticationCode(
            for: Data(canonicalString.utf8),
            using: key
        )
        return lowercaseHex(Array(authentication))
    }

    public static func sign(request: Request, credential: ApiSigningCredential) -> String {
        signature(
            secret: credential.secret,
            canonicalString: canonicalString(keyID: credential.keyID, request: request)
        )
    }

    public static func sha256Hex(_ data: Data) -> String {
        lowercaseHex(Array(SHA256.hash(data: data)))
    }

    private static func lowercaseHex(_ bytes: [UInt8]) -> String {
        bytes.map { String(format: "%02x", $0) }.joined()
    }
}
