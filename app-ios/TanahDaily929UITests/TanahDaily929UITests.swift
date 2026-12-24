import UIKit
import XCTest

final class TanahDaily929UITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    func testHomeShellLoadsWithAccessibleActions() throws {
        let app = XCUIApplication()
        app.launch()

        XCTAssertTrue(app.buttons["HomeGlobalSearch"].waitForExistence(timeout: 15))
        XCTAssertTrue(app.buttons["HomePreferences"].exists)
        XCTAssertTrue(app.buttons["HomeDailyPerek"].exists)
        XCTAssertTrue(app.buttons["HomeIndex"].exists)
        captureScreenshot(name: "after-home-native-navigation")
    }

    @MainActor
    func testAdaptiveShellMatchesDeviceWidthClass() throws {
        let app = XCUIApplication()
        app.launch()

        XCTAssertTrue(app.buttons["HomeGlobalSearch"].waitForExistence(timeout: 15))
        let splitShell = app.descendants(matching: .any).matching(identifier: "AdaptiveSplitShell").firstMatch
        let multiColumnHome = app.descendants(matching: .any).matching(identifier: "HomeMultiColumnLayout").firstMatch
        if UIDevice.current.userInterfaceIdiom == .pad {
            XCTAssertTrue(splitShell.waitForExistence(timeout: 5))
            XCTAssertTrue(multiColumnHome.exists)
        } else {
            XCTAssertFalse(splitShell.exists)
            XCTAssertFalse(multiColumnHome.exists)
        }
        captureScreenshot(name: "after-adaptive-home-shell")
    }

    @MainActor
    func testNativeNavigationChromeSupportsBackAndHome() throws {
        let app = XCUIApplication()
        app.launch()

        let termsButton = app.buttons["HomeTerms"]
        XCTAssertTrue(termsButton.waitForExistence(timeout: 15))
        termsButton.tap()

        XCTAssertTrue(app.navigationBars["תנאי שימוש ופרטיות"].waitForExistence(timeout: 5))
        captureScreenshot(name: "after-destination-native-navigation")
        let backButton = app.buttons["TopBarBackButton"]
        XCTAssertTrue(backButton.waitForExistence(timeout: 5))
        let homeButton = app.buttons["TopBarHomeButton"]
        XCTAssertTrue(homeButton.exists)

        homeButton.tap()
        XCTAssertTrue(app.buttons["HomeGlobalSearch"].waitForExistence(timeout: 5))

        app.buttons["HomeGlobalSearch"].tap()
        XCTAssertTrue(app.navigationBars["חיפוש"].waitForExistence(timeout: 5))
        XCTAssertTrue(backButton.waitForExistence(timeout: 5))
        backButton.tap()
        XCTAssertTrue(app.buttons["HomeDailyPerek"].waitForExistence(timeout: 5))
    }

    @MainActor
    func testRegularWidthTrailingEdgeSwipeReturnsFromDetailToHome() throws {
        guard UIDevice.current.userInterfaceIdiom == .pad else {
            throw XCTSkip("regular-width detail navigation regression")
        }
        let app = XCUIApplication()
        app.launch()

        let searchButton = app.buttons["HomeGlobalSearch"]
        XCTAssertTrue(searchButton.waitForExistence(timeout: 15))
        searchButton.tap()
        XCTAssertTrue(app.navigationBars["חיפוש"].waitForExistence(timeout: 5))

        let window = app.windows.firstMatch
        let trailingEdge = window.coordinate(withNormalizedOffset: CGVector(dx: 0.995, dy: 0.5))
        let inward = window.coordinate(withNormalizedOffset: CGVector(dx: 0.55, dy: 0.5))
        trailingEdge.press(forDuration: 0.05, thenDragTo: inward)

        XCTAssertTrue(app.buttons["HomeDailyPerek"].waitForExistence(timeout: 5))
        captureScreenshot(name: "after-detail-edge-swipe-home")
    }

    @MainActor
    func testIndexPickerUsesNativeAccessibleSheetChrome() throws {
        let app = XCUIApplication()
        app.launch()

        let indexButton = app.buttons["HomeIndex"]
        XCTAssertTrue(indexButton.waitForExistence(timeout: 15))
        indexButton.tap()

        XCTAssertTrue(app.navigationBars["בחירת פרק"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["PerekPickerCancel"].exists)
        XCTAssertTrue(app.buttons["PerekPickerConfirm"].exists)
        let popup = app.descendants(matching: .any).matching(identifier: "PerekPickerPopup").firstMatch
        XCTAssertTrue(popup.waitForExistence(timeout: 15))
        captureScreenshot(name: "after-picker-native-sheet")

        app.buttons["PerekPickerCancel"].tap()
        XCTAssertTrue(app.buttons["HomeIndex"].waitForExistence(timeout: 5))
    }

    @MainActor
    func testPickerRowsMeetMinimumTouchTarget() throws {
        let app = XCUIApplication()
        app.launch()

        let indexButton = app.buttons["HomeIndex"]
        XCTAssertTrue(indexButton.waitForExistence(timeout: 15))
        indexButton.tap()

        let seferRows = app.buttons.matching(identifier: "PickerSeferItem")
        XCTAssertTrue(seferRows.firstMatch.waitForExistence(timeout: 15))

        var unselectedRow: XCUIElement?
        for index in 0..<min(seferRows.count, 5) {
            let candidate = seferRows.element(boundBy: index)
            if candidate.exists && !candidate.isSelected {
                unselectedRow = candidate
                break
            }
        }

        let seferRow = try XCTUnwrap(unselectedRow)
        XCTAssertGreaterThanOrEqual(seferRow.frame.height, 44)

        seferRow.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.95)).tap()
        let selectedPredicate = NSPredicate(format: "selected == true")
        expectation(for: selectedPredicate, evaluatedWith: seferRow)
        waitForExpectations(timeout: 2)
    }

    private func captureScreenshot(name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
