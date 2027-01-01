import UIKit
import XCTest

extension TanahDaily929UITests {
    @MainActor
    func waitForNavigationIdle(in app: XCUIApplication) {
        let probe = app.descendants(matching: .any).matching(identifier: "ShellNavigationIdleProbe").firstMatch
        let readiness = NSPredicate(format: "value == %@", "navigation-idle")
        expectation(for: readiness, evaluatedWith: probe)
        waitForExpectations(timeout: 5)
    }

    @MainActor
    func tapWhenNavigationIdle(_ element: XCUIElement, in app: XCUIApplication) {
        waitForNavigationIdle(in: app)
        element.tap()
    }

    @MainActor
    func performProgrammaticTurn(source: XCUIElement, nextButton: XCUIElement) {
        let initialSource = source.label
        XCTAssertTrue(nextButton.waitForExistence(timeout: 5))
        nextButton.tap()
        let changedPredicate = NSPredicate(format: "label != %@", initialSource)
        expectation(for: changedPredicate, evaluatedWith: source)
        waitForExpectations(timeout: 5)
    }

    @MainActor
    func assertReaderSource(
        _ source: XCUIElement,
        equals expected: String,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        XCTAssertTrue(source.waitForExistence(timeout: 5), "Expected \(expected) to exist", file: file, line: line)
        let matching = NSPredicate(format: "label == %@", expected)
        let expectation = XCTNSPredicateExpectation(predicate: matching, object: source)
        XCTAssertEqual(
            XCTWaiter().wait(for: [expectation], timeout: 5),
            .completed,
            "Expected reader source \(expected), saw \(source.label)",
            file: file,
            line: line
        )
    }

    func dragHebrewTurn(on surface: XCUIElement, advancing: Bool) {
        // Upstream v0.1.8 proves this physical path for Hebrew: start in the
        // free-edge lane at 12% width and cross to 88% before resting.
        let left = surface.coordinate(withNormalizedOffset: CGVector(dx: 0.12, dy: 0.44))
        let right = surface.coordinate(withNormalizedOffset: CGVector(dx: 0.88, dy: 0.44))
        let start = advancing ? left : right
        let end = advancing ? right : left
        start.press(forDuration: 0.08, thenDragTo: end, withVelocity: .fast, thenHoldForDuration: 0.15)
    }

    // The reader uses the detail width left after the sidebar. Narrow iPads use the sheet too.
    @MainActor
    func expectsSpread(in flipBook: XCUIElement) -> Bool {
        UIDevice.current.userInterfaceIdiom == .pad && flipBook.frame.width >= 800
    }

    @MainActor
    func verifySpreadPairing(app: XCUIApplication, flipBook: XCUIElement, source: XCUIElement) {
        guard expectsSpread(in: flipBook) else { return }
        let primary = app.descendants(matching: .any).matching(identifier: "ReaderPrimaryPane").firstMatch
        let companion = app.descendants(matching: .any).matching(identifier: "ReaderCompanionPane").firstMatch
        let companionSource = app.descendants(matching: .any).matching(identifier: "ReaderCompanionPerekSource")
            .firstMatch
        XCTAssertFalse(app.buttons["ReaderCompanionOpen"].exists)
        XCTAssertTrue(primary.waitForExistence(timeout: 3))
        XCTAssertTrue(companion.waitForExistence(timeout: 3))
        XCTAssertTrue(companionSource.waitForExistence(timeout: 3))
        XCTAssertGreaterThan(primary.frame.minX, companion.frame.minX)
        XCTAssertEqual(companionSource.label, source.label)
    }

    func captureScreenshot(name: String) {
        let screenshot = XCUIScreen.main.screenshot()
        let attachment = XCTAttachment(screenshot: screenshot)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        // The xcresult bundle never leaves the CI runner, so mirror every capture
        // as a plain PNG the workflow can upload as visual evidence.
        let directory = URL(fileURLWithPath: "/tmp/tanah-ui-screenshots", isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            try screenshot.pngRepresentation.write(to: directory.appendingPathComponent("\(name).png"))
        } catch {
            print("screenshot mirror failed for \(name): \(error)")
        }
    }
}
