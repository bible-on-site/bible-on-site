import XCTest

extension TanahDaily929UITests {
    @MainActor
    func verifyScripturePreferences(app: XCUIApplication) {
        let picker = app.buttons["TaamimModePicker"]
        let masking = app.switches["DivineNameMaskingEnabled"]
        let switchControl = masking.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.5))
            .withOffset(CGVector(dx: 40, dy: 0))

        XCTAssertTrue(picker.waitForExistence(timeout: 5))
        XCTAssertEqual(picker.value as? String, "משולב")
        XCTAssertTrue(masking.exists)
        XCTAssertEqual(masking.value as? String, "1")
        picker.tap()
        XCTAssertTrue(app.buttons["תחתון"].waitForExistence(timeout: 5))
        app.buttons["תחתון"].tap()
        XCTAssertEqual(picker.value as? String, "תחתון")
        switchControl.tap()
        XCTAssertEqual(masking.value as? String, "0")
        captureScreenshot(name: "after-scripture-preferences-tachton-unmasked")
        picker.tap()
        XCTAssertTrue(app.buttons["עליון"].waitForExistence(timeout: 5))
        app.buttons["עליון"].tap()
        XCTAssertEqual(picker.value as? String, "עליון")
    }
}
