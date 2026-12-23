import Foundation
import TanahFeatureState
import TanahPlatform
import XCTest

/// Opt-in integration coverage for the first reader GraphQL operations.
///
/// The narrow iOS scaffold lane intentionally stays a macOS-only unsigned build
/// and XCTest job: it has no Rust toolchain, MySQL fixture database, or local
/// API startup step. These tests therefore remain skipped in that lane and run
/// on a host when `TANAH_API_INTEGRATION_URL` points at the repository Rust API.
/// Setting `TANAH_API_INTEGRATION_ENFORCING_URL` and
/// `TANAH_API_INTEGRATION_SIGNING_CREDENTIAL` additionally asserts the
/// signature-enforcing server lane: unsigned is rejected, then the same
/// operation succeeds through `ApiSignedURLSessionTransport`.
final class ReaderGraphQLRustAPIIntegrationTests: XCTestCase {
    private enum Environment {
        static let endpointVariable = "TANAH_API_INTEGRATION_URL"
        static let enforcingEndpointVariable = "TANAH_API_INTEGRATION_ENFORCING_URL"
        static let signingCredentialVariable = "TANAH_API_INTEGRATION_SIGNING_CREDENTIAL"

        static func endpoint() throws -> URL {
            try endpoint(variable: endpointVariable, description: "local Rust API")
        }

        static func enforcingEndpoint() throws -> URL {
            try endpoint(variable: enforcingEndpointVariable, description: "signature-enforcing local Rust API")
        }

        private static func endpoint(variable: String, description: String) throws -> URL {
            guard
                let rawValue = ProcessInfo.processInfo.environment[variable]?
                    .trimmingCharacters(in: .whitespacesAndNewlines),
                !rawValue.isEmpty
            else {
                throw XCTSkip("Set \(variable) to a running \(description) endpoint")
            }
            guard let endpoint = URL(string: rawValue) else {
                XCTFail("\(variable) is not a valid URL")
                throw InvalidConfiguration.invalidEndpoint
            }
            return endpoint
        }

        static func signingCredential() throws -> ApiSigningCredential {
            guard
                let credential = ApiSigningCredential(
                    rawValue: ProcessInfo.processInfo.environment[signingCredentialVariable]
                )
            else {
                throw XCTSkip(
                    "Set \(signingCredentialVariable) to the local enforcing API's test credential"
                )
            }
            return credential
        }
    }

    private enum InvalidConfiguration: Error {
        case invalidEndpoint
    }

    func testReaderOperationsExecuteAndDecodeAgainstTheLocalRustAPI() async throws {
        let client = makeClient(endpoint: try Environment.endpoint(), credential: nil)

        _ = try await client.execute(GetStarterRevisionOperation())
        let starterResponse = try await client.execute(GetStarterOperation())
        XCTAssertEqual(starterResponse.starter.perekArticlesCounters.count, 929)
        let starterArticle = try XCTUnwrap(
            starterResponse.starter.articles.first,
            "The repository API fixture must publish at least one article"
        )

        let summaries = try await client.execute(
            ArticlesByPerekIdOperation(perekId: starterArticle.perekId)
        )
        XCTAssertTrue(
            summaries.articlesByPerekId.contains { $0.id == starterArticle.id },
            "The per-perek operation must include the starter article for its perek"
        )

        let detail = try await client.execute(ArticleByIdOperation(id: starterArticle.id))
        XCTAssertEqual(detail.articleById?.id, starterArticle.id)
        XCTAssertEqual(detail.articleById?.perekId, starterArticle.perekId)

        _ = try await client.execute(
            DedicationsOperation(context: DedicationContextInput(perekIds: [starterArticle.perekId]))
        )
    }

    func testSignatureEnforcingRustAPIRejectsUnsignedAndAcceptsSignedReaderOperation() async throws {
        let endpoint = try Environment.enforcingEndpoint()
        let credential = try Environment.signingCredential()
        let unsignedClient = makeClient(endpoint: endpoint, credential: nil)

        do {
            _ = try await unsignedClient.execute(GetStarterRevisionOperation())
            XCTFail("The enforcing local API accepted an unsigned reader operation")
            return
        } catch let error as GraphQLOperationError {
            XCTAssertEqual(error, .httpStatus(401))
        } catch {
            XCTFail("Unsigned enforcement returned an unexpected error: \(error)")
            return
        }

        let signedClient = makeClient(endpoint: endpoint, credential: credential)
        _ = try await signedClient.execute(GetStarterRevisionOperation())
    }

    private func makeClient(
        endpoint: URL,
        credential: ApiSigningCredential?
    ) -> GraphQLOperationClient {
        let transport = ApiSignedURLSessionTransport(credentialResolver: { credential })
        return GraphQLOperationClient(endpoint: endpoint, transport: transport)
    }
}
