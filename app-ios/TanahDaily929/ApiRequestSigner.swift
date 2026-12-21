import CryptoKit
import Foundation

/// Credential shape shared with the MAUI client and API verifier (#3066):
/// `key-id:secret`, with both sides trimmed before use.
struct ApiSigningCredential: Equatable {
    let keyID: String
    let secret: Data

    init(keyID: String, secret: Data) {
        self.keyID = keyID
        self.secret = secret
    }

    init?(rawValue: String?) {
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

/// Byte-exact API request-signing primitives. The transport handler arrives in
/// a later phase; this first increment pins only the deterministic contract.
enum ApiRequestSigner {
    struct Request: Equatable {
        let method: String
        let path: String
        let unixTimestamp: Int64
        let nonce: String
        let body: Data
    }

    static let keyIDHeader = "x-api-key-id"
    static let timestampHeader = "x-api-timestamp"
    static let nonceHeader = "x-api-nonce"
    static let signatureHeader = "x-api-signature"

    static func canonicalString(keyID: String, request: Request) -> String {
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

    static func signature(secret: Data, canonicalString: String) -> String {
        let key = SymmetricKey(data: secret)
        let authentication = HMAC<SHA256>.authenticationCode(
            for: Data(canonicalString.utf8),
            using: key
        )
        return lowercaseHex(Array(authentication))
    }

    static func sign(request: Request, credential: ApiSigningCredential) -> String {
        signature(
            secret: credential.secret,
            canonicalString: canonicalString(keyID: credential.keyID, request: request)
        )
    }

    static func sha256Hex(_ data: Data) -> String {
        lowercaseHex(Array(SHA256.hash(data: data)))
    }

    private static func lowercaseHex(_ bytes: [UInt8]) -> String {
        bytes.map { String(format: "%02x", $0) }.joined()
    }
}
