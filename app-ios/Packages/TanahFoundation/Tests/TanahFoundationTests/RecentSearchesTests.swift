import Foundation
import TanahCore
import TanahFeatureState
import XCTest

final class RecentSearchesTests: XCTestCase {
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
