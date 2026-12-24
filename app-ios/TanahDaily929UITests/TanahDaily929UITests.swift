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

        let seferRow = app.buttons.matching(identifier: "PickerSeferItem").firstMatch
        XCTAssertTrue(seferRow.waitForExistence(timeout: 15))
        XCTAssertGreaterThanOrEqual(seferRow.frame.height, 44)
    }
}
