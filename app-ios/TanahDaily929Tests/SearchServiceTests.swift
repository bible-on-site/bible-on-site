import Foundation
import TanahFeatureState
import TanahPlatform
import XCTest

final class SearchServiceTests: XCTestCase {
    func testOfflineNavigationAuthorSearchAndAvailability() async throws {
        let service = SearchService(
            catalogService: PerekCatalogService(openDatabase: {
                .unavailable(reason: .packagedSourceUnavailable, detail: "test")
            }))
        let author = try JSONDecoder().decode(
            ReaderAuthor.self, from: Data(#"{"id":7,"articlesCount":1,"details":"","name":"יצחק ישראל"}"#.utf8)
        )
        let authorResult = try await service.search(" הָרַב  יִצְחָק ", authors: [author], todayDateNumber: 0)
        XCTAssertEqual(
            authorResult.hits.map(\.destination), [.route(.authorDetail(authorID: 7, authorName: author.name))])
        XCTAssertEqual(
            authorResult.notices,
            [
                "לחיפוש בפירושים, הורידו את הפירושים בהגדרות",
                "חיפוש תוכן מאמרים זמין רק עם חיבור רשת",
                "חיפוש תנכפדיה זמין רק עם חיבור רשת"
            ])
        XCTAssertTrue(authorResult.scriptureUnavailable)

        let screens = try await service.search("SETTINGS גופן", kinds: [.screen], authors: [], todayDateNumber: 0)
        XCTAssertEqual(screens.hits.map(\.destination), [.route(.preferences)])
        XCTAssertTrue(screens.notices.isEmpty)
        XCTAssertFalse(screens.scriptureUnavailable)
        XCTAssertEqual(
            SearchService.suggestions.map(\.destination),
            [
                .route(.calendar), .route(.masora), .route(.authors), .index
            ])
        let empty = try await service.search("   ", authors: [], todayDateNumber: 0)
        XCTAssertEqual(empty, SearchResponse())
    }
}
