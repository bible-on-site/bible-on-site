import Foundation
import TanahFeatureState
import TanahPlatform
import XCTest

#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

private final class ProbeCounter: @unchecked Sendable {
    private let lock = NSLock()
    private var backingValue = 0

    var value: Int {
        lock.lock()
        defer {
            lock.unlock()
        }
        return backingValue
    }

    func increment() {
        lock.lock()
        backingValue += 1
        lock.unlock()
    }
}

private final class FailingInputStream: InputStream {
    init() {
        super.init(data: Data())
    }

    override var streamStatus: Stream.Status {
        .open
    }

    override func read(_ buffer: UnsafeMutablePointer<UInt8>, maxLength len: Int) -> Int {
        -1
    }

    override func open() {}

    override func close() {}
}

final class ApiSignedURLSessionTransportTests: XCTestCase {
    private static let keyID = "poc-key-1"
    // Test-only golden vector for the byte-exact HMAC assertion — never a real credential.
    private static let secret = Data("poc-secret-do-not-use-in-prod".utf8)  // nosemgrep
    private static let timestamp: Int64 = 1_770_000_000
    private static let nonce = "01ab23cd45ef"
    private static let body = Data(#"{"query":"{ starter { generatedAt } }"}"#.utf8)
    private static let endpoint = URL(string: "https://api.example.test/")!

    func testSignedRequestProducesTheSharedGoldenHeaders() async throws {
        let transport = makeTransport()
        var request = URLRequest(url: try XCTUnwrap(URL(string: "https://api.example.test/")))
        request.httpMethod = "POST"
        request.httpBody = Self.body

        let signed = try await transport.signedRequest(from: request)

        XCTAssertEqual(signed.value(forHTTPHeaderField: ApiRequestSigner.keyIDHeader), Self.keyID)
        XCTAssertEqual(
            signed.value(forHTTPHeaderField: ApiRequestSigner.timestampHeader),
            String(Self.timestamp)
        )
        XCTAssertEqual(signed.value(forHTTPHeaderField: ApiRequestSigner.nonceHeader), Self.nonce)
        XCTAssertEqual(
            signed.value(forHTTPHeaderField: ApiRequestSigner.signatureHeader),
            "2aa0b630b4708872da3f898c176abf9bc577ac0e351565443816cd7a37fd2201"
        )
    }

    func testSignedRequestCanonicalizesRootAndDropsTheQuery() async throws {
        let transport = makeTransport()
        var request = URLRequest(
            url: try XCTUnwrap(URL(string: "https://api.example.test/graphql?ignored=true"))
        )
        request.httpMethod = "POST"
        request.httpBody = Self.body

        let signed = try await transport.signedRequest(from: request)

        XCTAssertEqual(
            signed.value(forHTTPHeaderField: ApiRequestSigner.signatureHeader),
            "aa698df42d610cad859d10724cf31c01f2ced556c2a27dfd01de611f1d9ffa55"
        )
        XCTAssertEqual(signed.url?.absoluteString, "https://api.example.test/graphql?ignored=true")
    }

    func testSignedRequestPreservesPercentEncodedPathBytes() async throws {
        let transport = makeTransport()
        var request = URLRequest(
            url: try XCTUnwrap(URL(string: "https://api.example.test/graphql%20entry"))
        )
        request.httpMethod = "POST"
        request.httpBody = Self.body

        let signed = try await transport.signedRequest(from: request)

        XCTAssertEqual(
            signed.value(forHTTPHeaderField: ApiRequestSigner.signatureHeader),
            "d4452e122fb2a901b2ba0b67c26c24d4a92da50d7ad1580043aea49d2aed705e"
        )
    }

    func testSignedRequestMatchesDotNetUriPathCanonicalization() async throws {
        let transport = makeTransport()
        let cases: [(rawPath: String, expectedSignature: String)] = [
            ("/graphql%41", "f98f4700c1e950204cf6510fdfb66f12a77939f955d2f3d80c866c39384e15a5"),
            ("/a/../b", "8b9caa29cbc9959dae283c14be651dd18a5305728b002dac1d16a0b788460654"),
            ("/%2e%2e/b", "8b9caa29cbc9959dae283c14be651dd18a5305728b002dac1d16a0b788460654"),
            ("/%7e", "9e275753cf7bd3456549cd08c49a17c4f1b479c9db9155b0a5ee17613f55fe30"),
            ("/%2f", "091efa7b9e04af0a81aa83ce6bbde23a115eea9e04e4a89fdea1c83d44bb0b13"),
            ("/a//../b", "19664e3bb30c1830cc7c24de1086a2f0d54bc328dd4949c5a1b25200a7cd775c"),
            ("/..///../blow", "48183cb60b724f6770ec117ecb893b7703b3b2688c988f723578455bee5b8a0e"),
            ("//.", "270eb4785e5b9ed66b7c623d241382dbbdff02347284fc1fb3757dcc39b668a9")
        ]

        for testCase in cases {
            var request = URLRequest(
                url: try XCTUnwrap(URL(string: "https://api.example.test\(testCase.rawPath)"))
            )
            request.httpMethod = "POST"
            request.httpBody = Self.body

            let signed = try await transport.signedRequest(from: request)

            XCTAssertEqual(
                signed.value(forHTTPHeaderField: ApiRequestSigner.signatureHeader),
                testCase.expectedSignature,
                testCase.rawPath
            )
        }
    }

    func testSignedRequestReadsABodyStreamIntoExactBytes() async throws {
        let transport = makeTransport()
        var request = URLRequest(url: try XCTUnwrap(URL(string: "https://api.example.test/")))
        request.httpMethod = "POST"
        request.httpBodyStream = InputStream(data: Self.body)

        let signed = try await transport.signedRequest(from: request)

        XCTAssertEqual(signed.httpBody, Self.body)
        XCTAssertNil(signed.httpBodyStream)
        XCTAssertEqual(
            signed.value(forHTTPHeaderField: ApiRequestSigner.signatureHeader),
            "2aa0b630b4708872da3f898c176abf9bc577ac0e351565443816cd7a37fd2201"
        )
    }

    func testUnreadableBodyStreamFailsBeforeAnyNetworkSend() async throws {
        let transport = makeTransport()
        var request = URLRequest(url: try XCTUnwrap(URL(string: "https://api.example.test/")))
        request.httpMethod = "POST"
        request.httpBodyStream = FailingInputStream()

        do {
            _ = try await transport.signedRequest(from: request)
            XCTFail("Expected an unreadable body stream error")
        } catch let error as ApiRequestSigningTransportError {
            XCTAssertEqual(error, .unreadableBodyStream)
        } catch {
            XCTFail("Unexpected error: \(error)")
        }
    }

    func testUnsignedTransportPassesTheRequestThrough() async throws {
        let transport = makeTransport(credentialResolver: { nil })
        var request = URLRequest(url: try XCTUnwrap(URL(string: "https://api.example.test/")))
        request.httpMethod = "POST"
        request.httpBody = Self.body

        let signed = try await transport.signedRequest(from: request)

        XCTAssertNil(signed.value(forHTTPHeaderField: ApiRequestSigner.keyIDHeader))
        XCTAssertNil(signed.value(forHTTPHeaderField: ApiRequestSigner.timestampHeader))
        XCTAssertNil(signed.value(forHTTPHeaderField: ApiRequestSigner.nonceHeader))
        XCTAssertNil(signed.value(forHTTPHeaderField: ApiRequestSigner.signatureHeader))
        XCTAssertEqual(signed.httpBody, Self.body)
    }

    func testCredentialResolutionIsSharedAcrossConcurrentRequests() async throws {
        let probes = ProbeCounter()
        let transport = makeTransport(credentialResolver: {
            probes.increment()
            return ApiSigningCredential(keyID: Self.keyID, secret: Self.secret)
        })
        var request = URLRequest(url: try XCTUnwrap(URL(string: "https://api.example.test/")))
        request.httpMethod = "POST"
        request.httpBody = Self.body
        let unsignedRequest = request

        async let first = transport.signedRequest(from: unsignedRequest)
        async let second = transport.signedRequest(from: unsignedRequest)
        _ = try await first
        _ = try await second

        XCTAssertEqual(probes.value, 1)
    }

    func testDefaultNonceFactoryProducesAGuidNShape() async throws {
        let transport = ApiSignedURLSessionTransport(
            credentialResolver: {
                ApiSigningCredential(keyID: Self.keyID, secret: Self.secret)
            },
            unixTimestamp: { Self.timestamp }
        )
        var request = URLRequest(url: try XCTUnwrap(URL(string: "https://api.example.test/")))
        request.httpMethod = "GET"

        let signed = try await transport.signedRequest(from: request)
        let generatedNonce = try XCTUnwrap(
            signed.value(forHTTPHeaderField: ApiRequestSigner.nonceHeader)
        )

        XCTAssertEqual(generatedNonce.count, 32)
        XCTAssertNotNil(
            generatedNonce.range(of: #"^[0-9a-f]{32}$"#, options: .regularExpression),
            generatedNonce
        )
    }

    func testSigningIntegrationUsesTheExactTypedRequestBody() async throws {
        let credential = ApiSigningCredential(keyID: Self.keyID, secret: Self.secret)
        let operation = ArticlesByPerekIdOperation(perekId: 9)
        let unsigned = try GraphQLRequestFactory.makeURLRequest(
            for: operation,
            endpoint: Self.endpoint
        )
        let body = try XCTUnwrap(unsigned.httpBody)

        let signed = try await makeTransport().signedRequest(from: unsigned)

        XCTAssertEqual(signed.httpBody, body)
        let expectedSignature = ApiRequestSigner.sign(
            request: ApiRequestSigner.Request(
                method: "POST",
                path: "/",
                unixTimestamp: Self.timestamp,
                nonce: Self.nonce,
                body: body
            ),
            credential: credential
        )
        XCTAssertEqual(
            signed.value(forHTTPHeaderField: ApiRequestSigner.signatureHeader),
            expectedSignature
        )
    }

    func testUnsignedDevelopmentPassesTypedOperationsThroughUnchanged() async throws {
        let operation = ArticleByIdOperation(id: 594)
        let unsigned = try GraphQLRequestFactory.makeURLRequest(
            for: operation,
            endpoint: Self.endpoint
        )

        let passedThrough = try await makeTransport(credentialResolver: { nil }).signedRequest(from: unsigned)

        XCTAssertEqual(passedThrough.httpBody, unsigned.httpBody)
        XCTAssertEqual(passedThrough.value(forHTTPHeaderField: "Content-Type"), "application/json")
        XCTAssertNil(passedThrough.value(forHTTPHeaderField: ApiRequestSigner.keyIDHeader))
        XCTAssertNil(passedThrough.value(forHTTPHeaderField: ApiRequestSigner.signatureHeader))
    }

    private func makeTransport(
        credentialResolver: ApiSignedURLSessionTransport.CredentialResolver? = nil
    ) -> ApiSignedURLSessionTransport {
        ApiSignedURLSessionTransport(
            credentialResolver: credentialResolver ?? {
                ApiSigningCredential(keyID: Self.keyID, secret: Self.secret)
            },
            unixTimestamp: { Self.timestamp },
            nonceFactory: { Self.nonce }
        )
    }
}
