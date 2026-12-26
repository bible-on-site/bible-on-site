import UIKit
import XCTest

extension TanahDaily929UITests {
    @MainActor
    func testRecitationControlsKeepActivePerekThroughTurnAndResize() {
        let device = XCUIDevice.shared
        defer { device.orientation = .portrait }
        let app = launchIsolatedApp(homePerekID: 1, recitationFixture: true)
        enterRecitationReader(app)
        let playPause = app.buttons["ReaderRecitationPlayPause"]
        let status = app.staticTexts["ReaderRecitationStatus"]
        playPause.tap()
        assertRecitationLabel("השהיה", button: playPause)
        XCTAssertTrue(status.label.contains("פרק א,"))
        captureScreenshot(name: "recitation-playing")

        playPause.tap()
        assertRecitationLabel("המשך", button: playPause)
        let pausedStatus = status.label
        let readerPane = app.descendants(matching: .any).matching(identifier: "ReaderPrimaryPane").firstMatch
        let source = readerPane.staticTexts["ReaderPerekSource"]
        performProgrammaticTurn(source: source, nextButton: app.buttons["ReaderNextPerek"])
        assertRecitationLabel("המשך", button: playPause)
        XCTAssertEqual(status.label, pausedStatus)

        let width = readerPane.frame.width
        device.orientation = .landscapeLeft
        let resized = NSPredicate { _, _ in abs(readerPane.frame.width - width) > 10 }
        expectation(for: resized, evaluatedWith: readerPane)
        waitForExpectations(timeout: 8)
        XCTAssertEqual(status.label, pausedStatus)
        playPause.tap()
        assertRecitationLabel("השהיה", button: playPause)
        XCTAssertTrue(status.label.contains("פרק א,"))
        captureScreenshot(name: "recitation-after-turn-and-resize")

        app.buttons["ReaderRecitationStop"].tap()
        assertRecitationLabel("נגן", button: playPause)
        playPause.tap()
        assertRecitationLabel("השהיה", button: playPause)
        XCTAssertTrue(status.label.contains("פרק ב,"))
        app.buttons["TopBarHomeButton"].tap()
        enterRecitationReader(app)
        assertRecitationLabel("נגן", button: playPause)
    }

    @MainActor
    func testRecitationPreviewSelectionAndSpeedControls() {
        let app = launchIsolatedApp(homePerekID: 1, recitationFixture: true)
        enterRecitationReader(app)
        let first = app.staticTexts["ReaderFirstPasuk"].firstMatch
        let second = app.staticTexts["ReaderPasuk-2"].firstMatch
        let playPause = app.buttons["ReaderRecitationPlayPause"]
        let stop = app.buttons["ReaderRecitationStop"]
        let status = app.staticTexts["ReaderRecitationStatus"]
        first.tap()
        let preview = NSPredicate(format: "label CONTAINS %@", "מתנגן")
        expectation(for: preview, evaluatedWith: status)
        waitForExpectations(timeout: 5)
        XCTAssertTrue(status.label.contains("פסוק א"))
        XCTAssertEqual(playPause.label, "נגן")
        stop.tap()

        app.buttons["ReaderRecitationSelection"].tap()
        XCTAssertFalse(playPause.isEnabled)
        second.tap()
        XCTAssertTrue(status.label.contains("1"))
        playPause.tap()
        assertRecitationLabel("השהיה", button: playPause)
        XCTAssertTrue(status.label.contains("פסוק ב"))

        playPause.tap()
        assertRecitationLabel("המשך", button: playPause)
        let speed = app.buttons["ReaderRecitationSpeed"]
        speed.tap()
        app.buttons["ReaderRecitationSpeed-1.5"].tap()
        XCTAssertEqual(speed.value as? String, "×1.5")
        assertRecitationLabel("המשך", button: playPause)

        second.tap()
        XCTAssertFalse(playPause.isEnabled)
        first.tap()
        assertRecitationLabel("נגן", button: playPause)
        playPause.tap()
        assertRecitationLabel("השהיה", button: playPause)
        XCTAssertTrue(status.label.contains("פסוק א"))
    }

    @MainActor
    func testSelectionKeepsPauseAvailableDuringChapterPlayback() {
        let app = launchIsolatedApp(homePerekID: 1, recitationFixture: true)
        enterRecitationReader(app)
        let playPause = app.buttons["ReaderRecitationPlayPause"]
        let selection = app.buttons["ReaderRecitationSelection"]
        let status = app.staticTexts["ReaderRecitationStatus"]

        playPause.tap()
        assertRecitationLabel("השהיה", button: playPause)
        selection.tap()
        assertRecitationLabel("השהיה", button: playPause)
        XCTAssertTrue(playPause.isEnabled)
        playPause.tap()
        assertRecitationLabel("נגן", button: playPause)
        XCTAssertFalse(playPause.isEnabled)
        XCTAssertTrue(status.label.contains("מושהה"))

        selection.tap()
        playPause.tap()
        assertRecitationLabel("השהיה", button: playPause)
        selection.tap()
        app.staticTexts["ReaderPasuk-2"].firstMatch.tap()
        assertRecitationLabel("השהיה", button: playPause)
        playPause.tap()
        assertRecitationLabel("נגן", button: playPause)
        XCTAssertTrue(playPause.isEnabled)
        XCTAssertTrue(status.label.contains("מושהה"))

        playPause.tap()
        assertRecitationLabel("השהיה", button: playPause)
        XCTAssertTrue(status.label.contains("פסוק ב"))
    }

    @MainActor
    private func enterRecitationReader(_ app: XCUIApplication) {
        let daily = app.buttons["HomeDailyPerek"]
        XCTAssertTrue(daily.waitForExistence(timeout: 15))
        daily.tap()
        XCTAssertTrue(app.staticTexts["ReaderFirstPasuk"].firstMatch.waitForExistence(timeout: 10))
        XCTAssertTrue(app.buttons["ReaderRecitationPlayPause"].isHittable)
    }

    @MainActor
    private func assertRecitationLabel(_ label: String, button: XCUIElement) {
        expectation(for: NSPredicate(format: "label == %@", label), evaluatedWith: button)
        waitForExpectations(timeout: 5)
    }
}
