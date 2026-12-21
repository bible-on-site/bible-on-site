import Foundation
import XCTest
@testable import TanahDaily929

final class ApiRequestSignerTests: XCTestCase {
    private let keyID = "poc-key-1"
    // Test-only golden vector for the byte-exact HMAC assertion — never a real credential.
    private let secret = Data("poc-secret-do-not-use-in-prod".utf8) // nosemgrep
    private let timestamp: Int64 = 1_770_000_000
    private let nonce = "01ab23cd45ef"

    func testGoldenVectorMatchesTheSharedApiContract() {
        let credential = ApiSigningCredential(keyID: keyID, secret: secret)
        let body = Data(#"{"query":"{ starter { generatedAt } }"}"#.utf8)
        let bodyHash = "4a3a5e8d9eacedde96151c445516b05e42bc909fdd9e8ba6d6a6fe10aefa3896"
        let expectedSignature = "2aa0b630b4708872da3f898c176abf9bc577ac0e351565443816cd7a37fd2201"

        let request = ApiRequestSigner.Request(
            method: "POST",
            path: "/",
            unixTimestamp: timestamp,
            nonce: nonce,
            body: body
        )

        XCTAssertEqual(ApiRequestSigner.sha256Hex(body), bodyHash)
        XCTAssertEqual(
            ApiRequestSigner.canonicalString(keyID: keyID, request: request),
            "v1\npoc-key-1\nPOST\n/\n1770000000\n01ab23cd45ef\n\(bodyHash)"
        )
        XCTAssertEqual(
            ApiRequestSigner.sign(request: request, credential: credential),
            expectedSignature
        )
    }

    func testEmptyGetRequestMatchesTheSharedGoldenVector() {
        let credential = ApiSigningCredential(keyID: keyID, secret: secret)

        let request = ApiRequestSigner.Request(
            method: "GET",
            path: "/",
            unixTimestamp: timestamp,
            nonce: nonce,
            body: Data()
        )

        XCTAssertEqual(
            ApiRequestSigner.sign(request: request, credential: credential),
            "33eb155a10367b4faa12f633e4b023992d0ed3c80d324abb1b4bb74307b39cda"
        )
    }

    func testCredentialParserTrimsAroundTheFirstSeparator() throws {
        let parsed = try XCTUnwrap(
            ApiSigningCredential(rawValue: "  poc-key-1: poc-secret-do-not-use-in-prod  ")
        )

        XCTAssertEqual(parsed.keyID, keyID)
        XCTAssertEqual(parsed.secret, secret)
    }

    func testCredentialParserPreservesColonsInsideTheSecret() throws {
        let parsed = try XCTUnwrap(
            ApiSigningCredential(rawValue: "  poc-key-1:sec:with:colons  ")
        )

        XCTAssertEqual(parsed.keyID, keyID)
        XCTAssertEqual(parsed.secret, Data("sec:with:colons".utf8))
    }

    func testCredentialParserRejectsMalformedValues() {
        for rawValue in [
            "", "   ", "missing-separator", " :secret", "key:", "key: "
        ] {
            XCTAssertNil(ApiSigningCredential(rawValue: rawValue), rawValue)
        }
        XCTAssertNil(ApiSigningCredential(rawValue: nil))
    }

    func testHeaderNamesMatchTheApiContract() {
        XCTAssertEqual(ApiRequestSigner.keyIDHeader, "x-api-key-id")
        XCTAssertEqual(ApiRequestSigner.timestampHeader, "x-api-timestamp")
        XCTAssertEqual(ApiRequestSigner.nonceHeader, "x-api-nonce")
        XCTAssertEqual(ApiRequestSigner.signatureHeader, "x-api-signature")
    }
}
