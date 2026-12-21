import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
import TanahFoundation
import XCTest

private actor RecordingGraphQLTransport: GraphQLHTTPTransport {
    private let body: Data
    private let statusCode: Int
    private var requests: [URLRequest] = []

    init(body: Data, statusCode: Int = 200) {
        self.body = body
        self.statusCode = statusCode
    }

    func data(for request: URLRequest) async throws -> (Data, URLResponse) {
        requests.append(request)
        let response = HTTPURLResponse(
            url: request.url ?? URL(fileURLWithPath: "/"),
            statusCode: statusCode,
            httpVersion: nil,
            headerFields: nil
        )
        return (body, try XCTUnwrap(response))
    }

    func recordedRequests() -> [URLRequest] {
        requests
    }
}

final class GraphQLOperationTests: XCTestCase {
    private static let keyID = "poc-key-1"
    // Test-only signing input — never a real credential.
    private static let secret = Data("poc-secret-do-not-use-in-prod".utf8) // nosemgrep
    private static let timestamp: Int64 = 1_770_000_000
    private static let nonce = "01ab23cd45ef"
    private static let endpoint = URL(string: "https://api.example.test/")!

    func testOperationDocumentsMatchTheFirstReaderContractSelections() {
        XCTAssertEqual(normalizedQuery(GetStarterRevisionOperation.query),
            "query GetStarterRevision { starterRevision }")
        let expectedGetStarter = """
        query GetStarter {
            starter {
                revision
                authors { id articlesCount details name }
                articles {
                    id perekId authorId abstract name priority revision coverageVerified
                    coveringSources { perekId pasuk }
                    readingMetric { wordCount estimatedSeconds wordsPerMinute calcVersion sourceHash }
                }
                perekArticlesCounters
                articleHebrewDateOverrides { articleId hebrewMonth hebrewDay }
            }
        }
        """
        XCTAssertEqual(
            normalizedQuery(GetStarterOperation.query),
            normalizedQuery(expectedGetStarter)
        )

        let expectedArticlesByPerekId = """
        query ArticlesByPerekId($perekId: Int!) {
            articlesByPerekId(perekId: $perekId) {
                id perekId authorId abstract name priority
                readingMetric { wordCount estimatedSeconds wordsPerMinute calcVersion sourceHash }
            }
        }
        """
        XCTAssertEqual(
            normalizedQuery(ArticlesByPerekIdOperation.query),
            normalizedQuery(expectedArticlesByPerekId)
        )

        let expectedArticleById = """
        query ArticleById($id: Int!) {
            articleById(id: $id) {
                id perekId authorId abstract articleContent name priority revision
                readingMetric { wordCount estimatedSeconds wordsPerMinute calcVersion sourceHash }
                progressUnits { key wordCount cumulativeWords }
            }
        }
        """
        XCTAssertEqual(
            normalizedQuery(ArticleByIdOperation.query),
            normalizedQuery(expectedArticleById)
        )

        let expectedDedications = """
        query Dedications($context: DedicationContextInput!) {
            dedications(context: $context) {
                id subject purposes expiresAt
                scopes {
                    kind perekIdLow perekIdHigh seferId helekId parashaId articleId entryId expiresAt
                }
            }
        }
        """
        XCTAssertEqual(
            normalizedQuery(DedicationsOperation.query),
            normalizedQuery(expectedDedications)
        )
    }

    func testRequestConstructionCarriesOperationVariablesAndUtf8WithoutNullNoise() throws {
        let operation = DedicationsOperation(
            context: DedicationContextInput(
                perekIds: [1],
                entryIds: ["משה"],
                masora: false
            )
        )

        let request = try GraphQLRequestFactory.makeURLRequest(
            for: operation,
            endpoint: Self.endpoint
        )

        XCTAssertEqual(request.httpMethod, "POST")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Content-Type"), "application/json")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Accept"), "application/json")
        let body = try XCTUnwrap(request.httpBody)
        let bodyString = try XCTUnwrap(String(data: body, encoding: .utf8))
        XCTAssertTrue(bodyString.contains("משה"), bodyString)
        XCTAssertFalse(bodyString.contains("seferIds"), bodyString)

        let object = try XCTUnwrap(
            JSONSerialization.jsonObject(with: body) as? [String: Any]
        )
        XCTAssertEqual(object["operationName"] as? String, "Dedications")
        XCTAssertEqual(object["query"] as? String, DedicationsOperation.query)
        let variables = try XCTUnwrap(object["variables"] as? [String: Any])
        let context = try XCTUnwrap(variables["context"] as? [String: Any])
        XCTAssertEqual(context["perekIds"] as? [Int], [1])
        XCTAssertEqual(context["entryIds"] as? [String], ["משה"])
        XCTAssertEqual(context["masora"] as? Bool, false)
    }

    func testStarterDecodingCoversAuthorsArticlesCountersMetricsAndDateOverrides() throws {
        let json = #"""
        {
            "data": {
                "starter": {
                    "revision": "42",
                    "authors": [
                        {
                            "id": 1,
                            "articlesCount": 4,
                            "details": "אב\"ד, רב העיר רמת גן",
                            "name": "הרב יעקב אריאל שליט\"א"
                        }
                    ],
                    "articles": [
                        {
                            "id": 594,
                            "perekId": 1,
                            "authorId": 7,
                            "abstract": null,
                            "name": "התורה - סיפורה של ארץ ישראל",
                            "priority": 0,
                            "revision": 3,
                            "coverageVerified": true,
                            "coveringSources": [{ "perekId": 1, "pasuk": 2 }],
                            "readingMetric": {
                                "wordCount": 361,
                                "estimatedSeconds": 99,
                                "wordsPerMinute": 220,
                                "calcVersion": 2,
                                "sourceHash": "abc123"
                            }
                        }
                    ],
                    "perekArticlesCounters": [5, 0, 2],
                    "articleHebrewDateOverrides": [
                        { "articleId": 594, "hebrewMonth": 1, "hebrewDay": 1 }
                    ]
                }
            }
        }
        """#
        let envelope = try GraphQLJSON.makeDecoder().decode(
            GraphQLResponseEnvelope<GetStarterOperation.ResponseData>.self,
            from: Data(json.utf8)
        )

        let starter = try XCTUnwrap(envelope.data?.starter)
        XCTAssertEqual(starter.revision, "42")
        XCTAssertEqual(starter.perekArticlesCounters, [5, 0, 2])
        XCTAssertEqual(starter.articleHebrewDateOverrides.map(\.articleId), [594])
        XCTAssertEqual(starter.authors.first?.articlesCount, 4)
        XCTAssertEqual(starter.authors.first?.name, #"הרב יעקב אריאל שליט"א"#)

        let article = try XCTUnwrap(starter.articles.first)
        XCTAssertEqual(article.id, 594)
        XCTAssertEqual(article.revision, 3)
        XCTAssertTrue(article.coverageVerified)
        XCTAssertEqual(article.coveringSources.first?.pasuk, 2)
        XCTAssertEqual(article.readingMetric?.estimatedSeconds, 99)
        XCTAssertEqual(article.readingMetric?.sourceHash, "abc123")
    }

    func testArticleOperationsDecodeListDetailProgressAndNullDetail() throws {
        let listJson = #"""
        {
            "data": {
                "articlesByPerekId": [
                    {
                        "id": 1,
                        "perekId": 9,
                        "authorId": 2,
                        "abstract": "<H1>ראש</H1>",
                        "name": "first article",
                        "priority": 10,
                        "readingMetric": null
                    }
                ]
            }
        }
        """#
        let listEnvelope = try GraphQLJSON.makeDecoder().decode(
            GraphQLResponseEnvelope<ArticlesByPerekIdOperation.ResponseData>.self,
            from: Data(listJson.utf8)
        )
        XCTAssertEqual(listEnvelope.data?.articlesByPerekId.first?.abstract, "<H1>ראש</H1>")

        let detailJson = #"""
        {
            "data": {
                "articleById": {
                    "id": 594,
                    "perekId": 1,
                    "authorId": 7,
                    "abstract": "<h1>התורה</h1>",
                    "articleContent": "<p>body</p>",
                    "name": "התורה",
                    "priority": 0,
                    "revision": 3,
                    "readingMetric": {
                        "wordCount": 361,
                        "estimatedSeconds": 99,
                        "wordsPerMinute": 220,
                        "calcVersion": 2,
                        "sourceHash": "abc123"
                    },
                    "progressUnits": [
                        { "key": "0", "wordCount": 12, "cumulativeWords": 12 }
                    ]
                }
            }
        }
        """#
        let detailEnvelope = try GraphQLJSON.makeDecoder().decode(
            GraphQLResponseEnvelope<ArticleByIdOperation.ResponseData>.self,
            from: Data(detailJson.utf8)
        )
        let detail = try XCTUnwrap(detailEnvelope.data?.articleById)
        XCTAssertEqual(detail.articleContent, "<p>body</p>")
        XCTAssertEqual(detail.progressUnits.first?.cumulativeWords, 12)

        let missingJson = #"{"data":{"articleById":null}}"#
        let missingEnvelope = try GraphQLJSON.makeDecoder().decode(
            GraphQLResponseEnvelope<ArticleByIdOperation.ResponseData>.self,
            from: Data(missingJson.utf8)
        )
        XCTAssertNil(missingEnvelope.data?.articleById)
    }

    func testDedicationsDecodeTypedScopesAndExpirations() throws {
        let json = #"""
        {
            "data": {
                "dedications": [
                    {
                        "id": 42,
                        "subject": "מרדכי בן זאב",
                        "purposes": ["לע\"נ"],
                        "expiresAt": "2030-06-15T12:34:56Z",
                        "scopes": [
                            { "kind": "SEFER", "seferId": 24, "expiresAt": null },
                            { "kind": "PEREK", "perekIdLow": 1, "perekIdHigh": 3 }
                        ]
                    }
                ]
            }
        }
        """#
        let envelope = try GraphQLJSON.makeDecoder().decode(
            GraphQLResponseEnvelope<DedicationsOperation.ResponseData>.self,
            from: Data(json.utf8)
        )

        let dedication = try XCTUnwrap(envelope.data?.dedications.first)
        XCTAssertEqual(dedication.subject, "מרדכי בן זאב")
        XCTAssertEqual(dedication.purposes, [#"לע"נ"#])
        XCTAssertEqual(dedication.scopes.first?.kind, .sefer)
        XCTAssertEqual(dedication.scopes.first?.seferId, 24)
        XCTAssertEqual(dedication.scopes.last?.kind, .perek)
        XCTAssertEqual(dedication.scopes.last?.perekIdHigh, 3)
    }

    func testClientDecodesASuccessfulTypedOperationAndSendsTheConstructedBody() async throws {
        let body = Data(#"""
        {
            "data": {
                "articlesByPerekId": [
                    {
                        "id": 1,
                        "perekId": 9,
                        "authorId": 2,
                        "abstract": null,
                        "name": "article",
                        "priority": 10,
                        "readingMetric": null
                    }
                ]
            }
        }
        """#.utf8)
        let transport = RecordingGraphQLTransport(body: body)
        let client = GraphQLOperationClient(endpoint: Self.endpoint, transport: transport)

        let data = try await client.execute(ArticlesByPerekIdOperation(perekId: 9))

        XCTAssertEqual(data.articlesByPerekId.map(\.id), [1])
        let recordedRequests = await transport.recordedRequests()
        let request = try XCTUnwrap(recordedRequests.first)
        let object = try XCTUnwrap(
            JSONSerialization.jsonObject(with: XCTUnwrap(request.httpBody)) as? [String: Any]
        )
        XCTAssertEqual(object["operationName"] as? String, "ArticlesByPerekId")
        let variables = try XCTUnwrap(object["variables"] as? [String: Any])
        XCTAssertEqual(variables["perekId"] as? Int, 9)
    }

    func testGraphQLErrorsMapWithLocationsPathAndExtensions() async throws {
        let body = Data(#"""
        {
            "data": null,
            "errors": [
                {
                    "message": "Article Not Found",
                    "locations": [{ "line": 1, "column": 19 }],
                    "path": ["articleById"],
                    "extensions": { "code": "NOT_FOUND", "statusCode": 404 }
                }
            ]
        }
        """#.utf8)
        let client = GraphQLOperationClient(
            endpoint: Self.endpoint,
            transport: RecordingGraphQLTransport(body: body)
        )

        do {
            _ = try await client.execute(ArticleByIdOperation(id: 594))
            XCTFail("Expected GraphQL errors")
        } catch let error as GraphQLOperationError {
            guard case let .graphQLErrors(errors) = error else {
                XCTFail("Unexpected operation error: \(error)")
                return
            }
            let graphQLError = try XCTUnwrap(errors.first)
            XCTAssertEqual(graphQLError.message, "Article Not Found")
            XCTAssertEqual(graphQLError.locations?.first?.column, 19)
            XCTAssertEqual(graphQLError.path, [.field("articleById")])
            XCTAssertEqual(graphQLError.extensions?["code"], .string("NOT_FOUND"))
            XCTAssertEqual(graphQLError.extensions?["statusCode"], .integer(404))
        } catch {
            XCTFail("Unexpected error: \(error)")
        }
    }

    func testResponseShapeFailuresMapDeterministically() async throws {
        let missingDataClient = GraphQLOperationClient(
            endpoint: Self.endpoint,
            transport: RecordingGraphQLTransport(body: Data(#"{"data":null}"#.utf8))
        )
        await assertOperationError(.missingData) {
            _ = try await missingDataClient.execute(GetStarterRevisionOperation())
        }

        let malformedClient = GraphQLOperationClient(
            endpoint: Self.endpoint,
            transport: RecordingGraphQLTransport(
                body: Data(#"""
                {
                    "data": {
                        "starter": {
                            "authors": [
                                { "id": null, "articlesCount": 0, "details": "", "name": "" }
                            ],
                            "articles": [],
                            "perekArticlesCounters": [],
                            "articleHebrewDateOverrides": []
                        }
                    }
                }
                """#.utf8)
            )
        )
        do {
            _ = try await malformedClient.execute(GetStarterOperation())
            XCTFail("Expected malformed response mapping")
        } catch let error as GraphQLOperationError {
            guard case let .malformedResponse(message) = error else {
                XCTFail("Unexpected operation error: \(error)")
                return
            }
            XCTAssertFalse(message.isEmpty)
        } catch {
            XCTFail("Unexpected error: \(error)")
        }
    }

    func testNonSuccessHTTPStatusMapsBeforeGraphQLDecoding() async throws {
        let client = GraphQLOperationClient(
            endpoint: Self.endpoint,
            transport: RecordingGraphQLTransport(body: Data(), statusCode: 401)
        )

        await assertOperationError(.httpStatus(401)) {
            _ = try await client.execute(GetStarterRevisionOperation())
        }
    }

    func testSigningIntegrationUsesTheExactTypedRequestBody() async throws {
        let credential = ApiSigningCredential(keyID: Self.keyID, secret: Self.secret)
        let operation = ArticlesByPerekIdOperation(perekId: 9)
        let unsigned = try GraphQLRequestFactory.makeURLRequest(
            for: operation,
            endpoint: Self.endpoint
        )
        let body = try XCTUnwrap(unsigned.httpBody)
        let transport = ApiSignedURLSessionTransport(
            credentialResolver: { credential },
            unixTimestamp: { Self.timestamp },
            nonceFactory: { Self.nonce }
        )

        let signed = try await transport.signedRequest(from: unsigned)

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
        let transport = ApiSignedURLSessionTransport(
            credentialResolver: { nil },
            unixTimestamp: { Self.timestamp },
            nonceFactory: { Self.nonce }
        )

        let passedThrough = try await transport.signedRequest(from: unsigned)

        XCTAssertEqual(passedThrough.httpBody, unsigned.httpBody)
        XCTAssertEqual(passedThrough.value(forHTTPHeaderField: "Content-Type"), "application/json")
        XCTAssertNil(passedThrough.value(forHTTPHeaderField: ApiRequestSigner.keyIDHeader))
        XCTAssertNil(passedThrough.value(forHTTPHeaderField: ApiRequestSigner.signatureHeader))
    }

    private func normalizedQuery(_ query: String) -> String {
        query.components(separatedBy: .whitespacesAndNewlines)
            .filter { !$0.isEmpty }
            .joined(separator: " ")
    }

    private func assertOperationError(
        _ expected: GraphQLOperationError,
        file: StaticString = #filePath,
        line: UInt = #line,
        operation: () async throws -> Void
    ) async {
        do {
            try await operation()
            XCTFail("Expected \(expected)", file: file, line: line)
        } catch let error as GraphQLOperationError {
            XCTAssertEqual(error, expected, file: file, line: line)
        } catch {
            XCTFail("Unexpected error: \(error)", file: file, line: line)
        }
    }
}
