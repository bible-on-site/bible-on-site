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
}
