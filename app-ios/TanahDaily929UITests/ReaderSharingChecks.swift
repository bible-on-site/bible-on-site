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
        captureScreenshot(name: name)
        // SwiftUI sheet cards dismiss only through swipe-to-dismiss; tapping outside never cancels them.
        sheet.swipeDown()
        if !sheet.waitForNonExistence(timeout: 2) {
            let top = sheet.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0))
            let bottom = sheet.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 1))
            top.press(forDuration: 0.05, thenDragTo: bottom)
        }
        XCTAssertTrue(sheet.waitForNonExistence(timeout: 5))
    }
}
