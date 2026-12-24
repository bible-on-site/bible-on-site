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
