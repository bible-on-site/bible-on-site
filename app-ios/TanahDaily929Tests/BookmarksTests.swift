import Foundation
import TanahFeatureState
import TanahPlatform
import XCTest

final class BookmarksTests: XCTestCase {
    func testBookmarksPersistInPerekOrderAndRejectOutOfRangeIDs() throws {
        try withPreferences { store, defaults in
            XCTAssertTrue(store.load().isEmpty)
            XCTAssertFalse(store.toggleBookmark(0))
            XCTAssertFalse(store.toggleBookmark(930))
            XCTAssertTrue(store.toggleBookmark(929))
            XCTAssertTrue(store.toggleBookmark(1))
            store.renameBookmark(929, customName: "  לימוד אישי \n")
            let reloaded = ShellPreferences(store: UserDefaultsPreferenceStore(defaults: defaults)).bookmarks
            XCTAssertEqual(reloaded.load().map(\.perekID), [1, 929])
            XCTAssertEqual(reloaded.load().map(\.customName), ["", "לימוד אישי"])
            XCTAssertTrue(reloaded.isBookmarked(929))
        }
    }

    func testRenameClearToggleAndDeleteDoNotLeaveOrphanedNames() throws {
        try withPreferences { store, _ in
            store.renameBookmark(1, customName: "לא שמור")
            XCTAssertFalse(store.isBookmarked(1))
            XCTAssertTrue(store.toggleBookmark(1))
            XCTAssertEqual(store.load().first?.customName, "")
            store.renameBookmark(1, customName: "שם אישי")
            XCTAssertEqual(store.load().first?.customName, "שם אישי")
            store.renameBookmark(1, customName: "  \n")
            XCTAssertEqual(store.load().first?.customName, "")

            store.renameBookmark(1, customName: "שם אישי")
            XCTAssertFalse(store.toggleBookmark(1))
            XCTAssertFalse(store.isBookmarked(1))
            XCTAssertTrue(store.toggleBookmark(1))
            XCTAssertEqual(store.load().first?.customName, "")
            store.renameBookmark(1, customName: "שם אישי")
            store.deleteBookmark(1)
            store.deleteBookmark(1)
            XCTAssertTrue(store.load().isEmpty)
            XCTAssertTrue(store.toggleBookmark(1))
            XCTAssertEqual(store.load().first?.customName, "")
        }
    }

    func testLoadFiltersInvalidStoredIDsAndRecoversFromMalformedPayload() throws {
        try withPreferences { store, defaults in
            defaults.set(#"{"0":"invalid","3":"  שם  ","930":"invalid"}"#, forKey: BookmarksStore.key)
            XCTAssertEqual(store.load().map(\.perekID), [3])
            XCTAssertEqual(store.load().first?.customName, "שם")
            XCTAssertFalse(store.isBookmarked(930))

            defaults.set("invalid JSON", forKey: BookmarksStore.key)
            XCTAssertTrue(store.load().isEmpty)
            XCTAssertTrue(store.toggleBookmark(1))
            XCTAssertEqual(store.load().map(\.perekID), [1])
        }
    }

    func testBookmarksRouteSupportsNavigationAndRestoration() throws {
        let route = ShellRoute.bookmarks
        XCTAssertEqual(route.routeName, "bookmarks")
        XCTAssertEqual(route.navigationTitle, "סימניות")
        XCTAssertFalse(route.isReader)
        XCTAssertNil(route.readerTarget)
        let state = RestorableNavigationState(schema: 1, stack: [.preferences, route], pendingAppLink: nil)
        XCTAssertTrue(RouteRestorationPolicy.isValid(state))
        XCTAssertEqual(
            try JSONDecoder().decode(RestorableNavigationState.self, from: JSONEncoder().encode(state)), state)
    }

    private func withPreferences(_ body: (BookmarksStore, UserDefaults) -> Void) throws {
        let suite = "bookmarks-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        body(ShellPreferences(store: UserDefaultsPreferenceStore(defaults: defaults)).bookmarks, defaults)
    }
}
