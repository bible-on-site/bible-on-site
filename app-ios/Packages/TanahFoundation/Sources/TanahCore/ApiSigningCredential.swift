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
