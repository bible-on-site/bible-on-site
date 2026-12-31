import UIKit
import XCTest

extension TanahDaily929UITests {
    @MainActor
    func testReaderLongPressSelectionCopiesAndSharesPesukim() {
        let app = launchIsolatedApp(homePerekID: 1)
        let daily = app.buttons["HomeDailyPerek"]
        XCTAssertTrue(daily.waitForExistence(timeout: 15))
        daily.tap()
        let first = app.staticTexts["ReaderFirstPasuk"].firstMatch
        let second = app.staticTexts["ReaderPasuk-2"].firstMatch
        XCTAssertTrue(second.waitForExistence(timeout: 10))

        second.press(forDuration: 1)
        let copy = app.buttons["ReaderSelectionCopy"]
        XCTAssertTrue(copy.waitForExistence(timeout: 5))
        XCTAssertTrue(second.isSelected)
        first.tap()
        XCTAssertTrue(first.isSelected)
        XCTAssertTrue(app.staticTexts["פסוקים שנבחרו: 2"].exists)
        captureScreenshot(name: "reader-selection-bar")

        copy.tap()
        XCTAssertTrue(second.isSelected)
        app.buttons["ReaderSelectionShare"].tap()
        dismissShareSheet(app, attaching: "reader-selection-share-sheet")

        app.buttons["ReaderSelectionClear"].tap()
        XCTAssertTrue(copy.waitForNonExistence(timeout: 5))
        XCTAssertFalse(second.isSelected)

        app.buttons["ReaderPerekShare"].firstMatch.tap()
        dismissShareSheet(app, attaching: "reader-perek-share-sheet")
        XCTAssertTrue(first.waitForExistence(timeout: 5))
    }

    @MainActor
    func testReaderSharingSelectionWorksWithRecitationDisabled() {
        let app = launchIsolatedApp(homePerekID: 1)
        let preferences = app.buttons["HomePreferences"]
        XCTAssertTrue(preferences.waitForExistence(timeout: 15))
        preferences.tap()
        let narration = app.switches["QriynotEnabled"]
        XCTAssertTrue(app.buttons["AliyahMinhagPicker"].waitForExistence(timeout: 8))
        for _ in 0..<8 where !narration.isHittable { app.swipeUp() }
        narration.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.5))
            .withOffset(CGVector(dx: 40, dy: 0))
            .tap()
        XCTAssertEqual(narration.value as? String, "0")
        app.buttons["TopBarHomeButton"].tap()
        app.buttons["HomeDailyPerek"].tap()

        let second = app.staticTexts["ReaderPasuk-2"].firstMatch
        XCTAssertTrue(second.waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["ReaderRecitationSelection"].exists)
        second.press(forDuration: 1)
        let copy = app.buttons["ReaderSelectionCopy"]
        XCTAssertTrue(copy.waitForExistence(timeout: 5))
        XCTAssertTrue(second.isSelected)
        captureScreenshot(name: "reader-selection-without-recitation")

        second.tap()
        XCTAssertTrue(copy.waitForNonExistence(timeout: 5))
        second.tap()
        XCTAssertFalse(second.isSelected)
    }

    @MainActor
    private func dismissShareSheet(_ app: XCUIApplication, attaching name: String) {
        let sheet = app.otherElements["ActivityListView"]
        XCTAssertTrue(sheet.waitForExistence(timeout: 10))
        // The sheet exists before it can be closed: its content is drawn by a separate
        // system process, and until it answers, ActivityListView is an empty panel whose
        // swipe does nothing. Wait for the cells that only arrive with the real content.
        if !sheet.cells.firstMatch.waitForExistence(timeout: 30) {
            print("share sheet content never materialized; attempting dismissal anyway")
        }
        captureScreenshot(name: name)
        // SwiftUI sheet cards dismiss only through swipe-to-dismiss; tapping outside never
        // cancels them. Retry, because the sheet changes height when its content arrives
        // and a swipe is aimed at the frame the sheet had a moment earlier.
        var dismissed = false
        for _ in 0..<3 {
            let closeButton = sheet.buttons["Close"]
            if closeButton.exists {
                closeButton.tap()
            } else {
                sheet.swipeDown()
            }
            if sheet.waitForNonExistence(timeout: 5) {
                dismissed = true
                break
            }
        }
        XCTAssertTrue(dismissed, "share sheet did not dismiss")
    }
}
