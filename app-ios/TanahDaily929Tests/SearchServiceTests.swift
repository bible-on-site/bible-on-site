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

    func testHistoryBoundsDeduplicatesAndRecoversFromCorruption() throws {
        let suite = "search-tests-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let store = UserDefaultsPreferenceStore(defaults: defaults)
        let history = RecentSearches(store: store)
        store.setString("{bad json", forKey: "RecentSearches.v1")
        XCTAssertTrue(history.load().isEmpty)
        history.record("  בְּרֵאשִׁית ")
        history.record("שלום")
        XCTAssertEqual(history.record("בראשית"), ["בראשית", "שלום"])
        for index in 0..<25 { history.record("query \(index)") }
        let long = String(repeating: "א", count: 600)
        history.record(" \(long) ")
        let saved = RecentSearches(store: store).load()
        XCTAssertEqual(saved.count, 20)
        XCTAssertEqual(saved.first?.count, 512)
        XCTAssertEqual(saved.dropFirst().first, "query 24")
        XCTAssertEqual(saved.last, "query 6")
        XCTAssertEqual(SearchText.normalize("  עַֽל־אֱלֹהִים "), "על אלהים")
    }
}
