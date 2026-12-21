import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
import TanahFoundation
import XCTest

final class ApiSignedURLSessionTransportTests: XCTestCase {
    private static let keyID = "poc-key-1"
    // Test-only golden vector for the byte-exact HMAC assertion — never a real credential.
    private static let secret = Data("poc-secret-do-not-use-in-prod".utf8) // nosemgrep
    private static let timestamp: Int64 = 1_770_000_000
    private static let nonce = "01ab23cd45ef"
    private static let body = Data(#"{"query":"{ starter { generatedAt } }"}"#.utf8)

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

    private final class CapturedRequest: @unchecked Sendable {
        private let lock = NSLock()
        private var backingRequest: URLRequest?

        var request: URLRequest? {
            lock.lock()
            defer {
                lock.unlock()
            }
            return backingRequest
        }

        func record(_ request: URLRequest) {
            lock.lock()
            backingRequest = request
            lock.unlock()
        }

        func clear() {
            lock.lock()
            backingRequest = nil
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

    private final class CaptureURLProtocol: URLProtocol {
        static let captured = CapturedRequest()
        static let responseBody = Data(#"{"data":{"ok":true}}"#.utf8)

        override class func canInit(with request: URLRequest) -> Bool {
            request.url?.host == "api.example.test"
        }

        override class func canonicalRequest(for request: URLRequest) -> URLRequest {
            request
        }

        override func startLoading() {
            Self.captured.record(request)
            guard let url = request.url,
                  let response = HTTPURLResponse(
                      url: url,
                      statusCode: 200,
                      httpVersion: nil,
                      headerFields: ["Content-Type": "application/json"]
                  ) else {
                client?.urlProtocol(self, didFailWithError: URLError(.badURL))
                return
            }
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: Self.responseBody)
            client?.urlProtocolDidFinishLoading(self)
        }

        override func stopLoading() {}
    }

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
            ("/a//../b", "19664e3bb30c1830cc7c24de1086a2f0d54bc328dd4949c5a1b25200a7cd775c")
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

    func testDataSendsTheSignedRequestThroughURLSession() async throws {
        CaptureURLProtocol.captured.clear()
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [CaptureURLProtocol.self]
        let session = URLSession(configuration: configuration)
        defer {
            session.invalidateAndCancel()
        }
        let transport = makeTransport(session: session)
        var request = URLRequest(url: try XCTUnwrap(URL(string: "https://api.example.test/")))
        request.httpMethod = "POST"
        request.httpBody = Self.body

        let (data, response) = try await transport.data(for: request)

        XCTAssertEqual(data, CaptureURLProtocol.responseBody)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200)
        let sent = try XCTUnwrap(CaptureURLProtocol.captured.request)
        XCTAssertEqual(
            sent.value(forHTTPHeaderField: ApiRequestSigner.signatureHeader),
            "2aa0b630b4708872da3f898c176abf9bc577ac0e351565443816cd7a37fd2201"
        )
    }

    private func makeTransport(
        session: URLSession = .shared,
        credentialResolver: ApiSignedURLSessionTransport.CredentialResolver? = nil
    ) -> ApiSignedURLSessionTransport {
        ApiSignedURLSessionTransport(
            session: session,
            credentialResolver: credentialResolver ?? {
                ApiSigningCredential(keyID: Self.keyID, secret: Self.secret)
            },
            unixTimestamp: { Self.timestamp },
            nonceFactory: { Self.nonce }
        )
    }
}
