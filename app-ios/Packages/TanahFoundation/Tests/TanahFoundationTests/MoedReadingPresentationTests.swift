import Foundation
import TanahFeatureState
import XCTest

final class MoedReadingPresentationTests: XCTestCase {
    func testArticlesUseCatalogueIDsInOrderRatherThanPerekMembership() async throws {
        let unit = try await makeMoedReadingUnit()
        let snapshot = try makeStarterResponseData(
            revision: nil,
            articles: [
                StarterArticleFixture(id: 7, perekID: 1, priority: 1),
                StarterArticleFixture(id: 99, perekID: 1, priority: 1),
                StarterArticleFixture(id: 9, perekID: 30, priority: 1)
            ]
        ).starter

        XCTAssertEqual(MoedReadingPresentation.articles(for: unit, snapshot: snapshot).map(\.id), [9, 7])
        XCTAssertTrue(MoedReadingPresentation.articles(for: unit, snapshot: nil).isEmpty)
    }
}
