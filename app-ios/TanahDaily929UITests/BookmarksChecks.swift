import XCTest

extension TanahDaily929UITests {
    @MainActor
    func testBookmarkLifecycle() {
        let app = launchIsolatedApp(homePerekID: 1)
        let back = app.buttons["TopBarBackButton"]
        let empty = app.staticTexts["BookmarksEmptyLabel"]

        openBookmarks(in: app)
        XCTAssertTrue(empty.waitForExistence(timeout: 5))
        back.tap()
        back.tap()

        let today = app.buttons["HomeDailyPerek"]
        XCTAssertTrue(today.waitForExistence(timeout: 15))
        today.tap()
        let toggle = app.buttons["ReaderBookmarkToggle"]
        XCTAssertTrue(toggle.waitForExistence(timeout: 15))
        XCTAssertEqual(toggle.label, "שמירת סימניה")
        XCTAssertEqual(toggle.value as? String, "לא מסומן")
        toggle.tap()
        XCTAssertEqual(toggle.label, "הסרת סימניה")
        XCTAssertEqual(toggle.value as? String, "מסומן")
        back.tap()

        openBookmarks(in: app)
        let open = app.buttons["BookmarkOpen_1"]
        XCTAssertTrue(open.waitForExistence(timeout: 5))
        let canonicalSource = NSPredicate(format: "label == %@", "בראשית א")
        expectation(for: canonicalSource, evaluatedWith: open)
        waitForExpectations(timeout: 5)

        renameBookmark(in: app)
        XCTAssertTrue(open.label.contains("My study"))
        XCTAssertTrue(open.label.contains("בראשית א"))
        captureScreenshot(name: "bookmarks-manager")

        open.tap()
        XCTAssertTrue(toggle.waitForExistence(timeout: 15))
        XCTAssertEqual(toggle.value as? String, "מסומן")
        back.tap()

        let delete = app.buttons["BookmarkDelete_1"]
        XCTAssertTrue(delete.waitForExistence(timeout: 5))
        delete.tap()
        let confirmation = app.alerts["מחיקת סימניה"]
        XCTAssertTrue(confirmation.waitForExistence(timeout: 5))
        confirmation.buttons["מחיקה"].tap()
        XCTAssertTrue(empty.waitForExistence(timeout: 5))
        XCTAssertFalse(open.exists)
    }

    @MainActor
    private func openBookmarks(in app: XCUIApplication) {
        let preferences = app.buttons["HomePreferences"]
        XCTAssertTrue(preferences.waitForExistence(timeout: 15))
        preferences.tap()
        let bookmarks = app.buttons["PreferencesBookmarks"]
        XCTAssertTrue(bookmarks.waitForExistence(timeout: 5))
        bookmarks.tap()
        XCTAssertTrue(app.navigationBars["סימניות"].waitForExistence(timeout: 5))
    }

    @MainActor
    private func renameBookmark(in app: XCUIApplication) {
        app.buttons["BookmarkRename_1"].tap()
        let editor = app.textFields["BookmarkNameEditor_1"]
        XCTAssertTrue(editor.waitForExistence(timeout: 5))
        XCTAssertEqual(editor.placeholderValue, "בראשית א")
        editor.tap()
        editor.typeText("My study")
        app.buttons["BookmarkNameSave_1"].tap()
    }
}
