import UIKit
import XCTest

extension TanahDaily929UITests {
    @MainActor
    func testExternalLinksJumpToPasukAndRestoreArticleOverReader() throws {
        let app = launchIsolatedApp()
        let firstPasuk = app.staticTexts["ReaderFirstPasuk"]
        app.open(try XCTUnwrap(URL(string: "tanah929://929/1?pasuk=12")))
        let reader = app.descendants(matching: .any).matching(identifier: "ReaderPrimaryPane").firstMatch
        assertPasukAtReadingEdge(12, reader: reader)
        XCTAssertFalse(firstPasuk.isHittable)

        app.open(try XCTUnwrap(URL(string: "tanah929://929/1?pasuk=19")))
        assertPasukVisible(19, reader: reader)
        XCTAssertFalse(reader.staticTexts["ReaderPasuk-12"].isHittable)

        app.terminate()
        let articleApp = launchIsolatedApp(
            starterSnapshot: Self.articleSnapshot,
            initialURL: try XCTUnwrap(URL(string: "tanah929://929/1/7"))
        )
        let articleAuthor = articleApp.buttons["ArticleDetailAuthor"]
        XCTAssertTrue(articleAuthor.waitForExistence(timeout: 10))
        XCTAssertEqual(articleAuthor.label, "מחבר לדוגמה")
        XCTAssertTrue(articleApp.buttons["ArticleDetailRetry"].waitForExistence(timeout: 5))
        articleApp.terminate()
        articleApp.launch()

        XCTAssertTrue(articleAuthor.waitForExistence(timeout: 10))
        articleApp.buttons["TopBarBackButton"].tap()
        let restoredFirstPasuk = articleApp.staticTexts["ReaderFirstPasuk"]
        XCTAssertTrue(restoredFirstPasuk.waitForExistence(timeout: 8))
        XCTAssertTrue(restoredFirstPasuk.isHittable)
    }

    @MainActor
    func testPasukLinkTakesPrecedenceOverActiveRecitation() throws {
        let url = try XCTUnwrap(URL(string: "tanah929://929/1?pasuk=12"))
        let app = launchIsolatedApp(initialURL: url, recitationFixture: true)
        let reader = app.descendants(matching: .any).matching(identifier: "ReaderPrimaryPane").firstMatch
        assertPasukAtReadingEdge(12, reader: reader)
        app.buttons["ReaderRecitationPlayPause"].tap()
        XCTAssertTrue(reader.staticTexts["ReaderFirstPasuk"].firstMatch.waitForExistence(timeout: 5))
        XCTAssertTrue(reader.staticTexts["ReaderFirstPasuk"].firstMatch.isHittable)

        app.open(url)
        assertPasukAtReadingEdge(12, reader: reader)
        XCTAssertFalse(reader.staticTexts["ReaderFirstPasuk"].firstMatch.isHittable)
    }

    @MainActor
    func testLiveResizePreservesScrolledPasuk() throws {
        let device = XCUIDevice.shared
        device.orientation = .portrait
        defer { device.orientation = .portrait }
        let app = launchIsolatedApp(homePerekID: 1)
        let dailyPerek = app.buttons["HomeDailyPerek"]
        XCTAssertTrue(dailyPerek.waitForExistence(timeout: 15))
        dailyPerek.tap()

        let reader = app.descendants(matching: .any).matching(identifier: "ReaderPrimaryPane").firstMatch
        let firstPasuk = reader.staticTexts["ReaderFirstPasuk"]
        XCTAssertTrue(firstPasuk.waitForExistence(timeout: 15))
        XCTAssertTrue(firstPasuk.isHittable)
        let start = reader.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.82))
        let end = reader.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.24))
        start.press(forDuration: 0.1, thenDragTo: end, withVelocity: .slow, thenHoldForDuration: 0.2)
        XCTAssertFalse(firstPasuk.isHittable)
        let anchoredPasuk = try XCTUnwrap(pasukAtReadingEdge(reader: reader))
        captureScreenshot(name: "resize-before-portrait")

        for orientation in [UIDeviceOrientation.landscapeLeft, .portrait] {
            let priorWidth = reader.frame.width
            device.orientation = orientation
            let resized = NSPredicate { _, _ in abs(reader.frame.width - priorWidth) > 10 }
            XCTAssertEqual(
                XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: resized, object: nil)], timeout: 5),
                .completed)
            assertPasukAtReadingEdge(anchoredPasuk, reader: reader)
            captureScreenshot(name: "resize-after-\(orientation.rawValue)")
        }
    }

    @MainActor
    private func assertPasukVisible(_ number: Int, reader: XCUIElement) {
        let pasuk = reader.staticTexts["ReaderPasuk-\(number)"]
        let visible = NSPredicate { _, _ in
            reader.exists && pasuk.exists && reader.frame.intersects(pasuk.frame)
        }
        expectation(for: visible, evaluatedWith: pasuk)
        waitForExpectations(timeout: 8)
    }

    private func pasukAtReadingEdge(reader: XCUIElement) -> Int? {
        let top = reader.frame.minY
        return reader.staticTexts.matching(NSPredicate(format: "identifier BEGINSWITH %@", "ReaderPasuk-"))
            .allElementsBoundByIndex
            .first { $0.frame.maxY > top + 1 && $0.frame.minY < reader.frame.maxY }
            .flatMap { Int($0.identifier.dropFirst("ReaderPasuk-".count)) }
    }

    @MainActor
    private func assertPasukAtReadingEdge(_ number: Int, reader: XCUIElement) {
        let expected = NSPredicate { _, _ in self.pasukAtReadingEdge(reader: reader) == number }
        expectation(for: expected, evaluatedWith: reader)
        waitForExpectations(timeout: 8)
    }

    @MainActor
    func testAccessibilityTextSizeKeepsPickerAndTurnControlsUsable() {
        let app = launchIsolatedApp(homePerekID: 1, accessibilityTextSize: true)
        XCTAssertTrue(app.buttons["HomeIndex"].waitForExistence(timeout: 15))
        app.buttons["HomeIndex"].tap()
        let sefer = app.descendants(matching: .any).matching(identifier: "AccessiblePickerSefer").firstMatch
        XCTAssertTrue(sefer.waitForExistence(timeout: 5), app.debugDescription)
        XCTAssertTrue(sefer.isHittable)
        captureScreenshot(name: "accessibility-text-size-index")
        app.buttons["PerekPickerCancel"].tap()

        app.buttons["HomeDailyPerek"].tap()
        let source = app.staticTexts["ReaderPerekSource"]
        XCTAssertTrue(source.waitForExistence(timeout: 8))
        let next = app.buttons["ReaderNextPerek"]
        XCTAssertTrue(next.isHittable)
        XCTAssertEqual(next.label, "הפרק הבא")
        XCTAssertGreaterThanOrEqual(next.frame.height, 44)
        captureScreenshot(name: "accessibility-text-size-reader")
        performProgrammaticTurn(source: source, nextButton: next)
    }
}
