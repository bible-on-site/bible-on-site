import UIKit
import XCTest

extension TanahDaily929UITests {
    func launchIsolatedApp(
        homePerekID: Int? = nil, masoraMenuEnabled: Bool = false, starterSnapshot: String? = nil,
        accessibilityTextSize: Bool = false, initialURL: URL? = nil, recitationFixture: Bool = false,
        reduceMotion: Bool = false
    ) -> XCUIApplication {
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication()
        if recitationFixture { app.launchArguments.append("-UITestRecitationFixture") }
        app.launchEnvironment["TANAH_UI_TEST_STATE_ID"] = UUID().uuidString
        app.launchEnvironment["TANAH_UI_TEST_OFFLINE"] = "1"
        app.launchEnvironment["TANAH_UI_TEST_STARTER_SNAPSHOT"] = starterSnapshot
        if accessibilityTextSize {
            app.launchArguments += [
                "-UIPreferredContentSizeCategoryName", UIContentSizeCategory.accessibilityExtraExtraExtraLarge.rawValue
            ]
        }
        if reduceMotion {
            app.launchEnvironment["TANAH_UI_TEST_REDUCE_MOTION"] = "1"
        }
        if masoraMenuEnabled {
            app.launchEnvironment["TANAH_UI_TEST_MASORA_MENU_ENABLED"] = "1"
        }
        if let homePerekID {
            app.launchEnvironment["TANAH_UI_TEST_HOME_PEREK_ID"] = String(homePerekID)
        }
        if let initialURL {
            app.open(initialURL)
        } else {
            app.launch()
        }
        return app
    }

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
        assertHittable(restoredFirstPasuk, "the restored first pasuk")
    }

    @MainActor
    func testPasukLinkTakesPrecedenceOverActiveRecitation() throws {
        let url = try XCTUnwrap(URL(string: "tanah929://929/1?pasuk=12"))
        let app = launchIsolatedApp(initialURL: url, recitationFixture: true)
        let reader = app.descendants(matching: .any).matching(identifier: "ReaderPrimaryPane").firstMatch
        assertPasukAtReadingEdge(12, reader: reader)
        app.buttons["ReaderRecitationPlayPause"].tap()
        XCTAssertTrue(reader.staticTexts["ReaderFirstPasuk"].firstMatch.waitForExistence(timeout: 5))
        assertHittable(reader.staticTexts["ReaderFirstPasuk"].firstMatch, "the first pasuk before recitation")

        app.open(url)
        assertPasukAtReadingEdge(12, reader: reader)
        XCTAssertFalse(reader.staticTexts["ReaderFirstPasuk"].firstMatch.isHittable)
    }

    @MainActor
    func testRepeatedExternalPasukLinkReplaysAfterScrollingAway() throws {
        let url = try XCTUnwrap(URL(string: "tanah929://929/1?pasuk=19"))
        let app = launchIsolatedApp(initialURL: url)
        let reader = app.descendants(matching: .any).matching(identifier: "ReaderPrimaryPane").firstMatch
        assertPasukAtReadingEdge(19, reader: reader)

        let firstPasuk = reader.staticTexts["ReaderFirstPasuk"].firstMatch
        for _ in 0..<8 where !firstPasuk.isHittable {
            app.swipeDown(velocity: .fast)
        }
        let scrolledToTop = NSPredicate { _, _ in firstPasuk.isHittable }
        expectation(for: scrolledToTop, evaluatedWith: firstPasuk)
        waitForExpectations(timeout: 5)

        app.open(url)
        assertPasukAtReadingEdge(19, reader: reader)
    }

    @MainActor
    func testLiveResizePreservesScrolledPasuk() throws {
        let device = XCUIDevice.shared
        device.orientation = .portrait
        defer { device.orientation = .portrait }
        let isPad = UIDevice.current.userInterfaceIdiom == .pad
        let app = launchReaderResizeApp(isPad: isPad)
        let dailyPerek = app.buttons["HomeDailyPerek"]
        XCTAssertTrue(dailyPerek.waitForExistence(timeout: 15))
        dailyPerek.tap()

        let source = app.staticTexts["ReaderPerekSource"].firstMatch
        XCTAssertTrue(source.waitForExistence(timeout: 8))
        let perek = source.label
        let companionOpen = app.buttons["ReaderCompanionOpen"]
        let companionSource = app.descendants(matching: .any).matching(identifier: "ReaderCompanionPerekSource")
            .firstMatch
        if isPad {
            XCTAssertTrue(companionOpen.waitForExistence(timeout: 8), "Expected a single pane in portrait")
            XCTAssertFalse(companionSource.exists)
        }

        let reader = app.descendants(matching: .any).matching(identifier: "ReaderPrimaryPane").firstMatch
        let firstPasuk = reader.staticTexts["ReaderFirstPasuk"]
        XCTAssertTrue(firstPasuk.waitForExistence(timeout: 15))
        assertHittable(firstPasuk, "the first pasuk before live resize")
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
            XCTAssertEqual(source.label, perek)
            if isPad && orientation == .landscapeLeft {
                XCTAssertTrue(companionSource.waitForExistence(timeout: 8), "Expected a spread in landscape")
                XCTAssertEqual(companionSource.label, perek)
                XCTAssertFalse(companionOpen.exists)
            }
            captureScreenshot(name: "resize-after-\(orientation.rawValue)")
        }

        if isPad {
            assertCompactCompanionAccess(open: companionOpen, source: companionSource, perek: perek)
        }
    }

    @MainActor
    private func launchReaderResizeApp(isPad: Bool) -> XCUIApplication {
        let app = launchIsolatedApp(homePerekID: 1)
        if isPad {
            let portraitWidth = app.windows.firstMatch.frame.width
            let category: UIContentSizeCategory = portraitWidth > 900 ? .extraExtraExtraLarge : .extraLarge
            app.launchArguments += ["-UIPreferredContentSizeCategoryName", category.rawValue]
            app.launch()
        }
        return app
    }

    @MainActor
    private func assertCompactCompanionAccess(open: XCUIElement, source: XCUIElement, perek: String) {
        XCTAssertTrue(open.waitForExistence(timeout: 8))
        XCTAssertFalse(source.exists)
        open.tap()
        XCTAssertTrue(source.waitForExistence(timeout: 8))
        XCTAssertEqual(source.label, perek)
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
        // Read the pane and its rows together so each poll needs only one accessibility snapshot.
        guard let pane = try? reader.snapshot() else { return nil }
        let prefix = "ReaderPasuk-"
        var pending = Array(pane.children.reversed())
        while let row = pending.popLast() {
            if row.elementType == .staticText, row.identifier.hasPrefix(prefix),
                row.frame.maxY > pane.frame.minY + 1, row.frame.minY < pane.frame.maxY
            {
                return Int(row.identifier.dropFirst(prefix.count))
            }
            pending.append(contentsOf: row.children.reversed())
        }
        return nil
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
        assertHittable(sefer, "the accessibility-sized sefer picker row")
        captureScreenshot(name: "accessibility-text-size-index")
        app.buttons["PerekPickerCancel"].tap()

        app.buttons["HomeDailyPerek"].tap()
        let source = app.staticTexts["ReaderPerekSource"]
        XCTAssertTrue(source.waitForExistence(timeout: 8))
        let next = app.buttons["ReaderNextPerek"]
        assertHittable(next, "the next-perek control at accessibility text size")
        XCTAssertEqual(next.label, "הפרק הבא")
        XCTAssertGreaterThanOrEqual(next.frame.height, 44)
        captureScreenshot(name: "accessibility-text-size-reader")
        performProgrammaticTurn(source: source, nextButton: next)
    }

    @MainActor
    func testCalendarReaderAccessibilityAudit() throws {
        let app = launchIsolatedApp(homePerekID: 1, recitationFixture: true)
        enterRecitationReader(app)
        // Contrast samples offscreen ScrollView pixels (scripture measures 15.08:1).
        // Dynamic Type reports a nil element on the UIPageViewController host; the AX5 test verifies scaling.
        // Text clipping flags fully visible pasuk rows with Hebrew nikud and taamim.
        try app.performAccessibilityAudit(
            for: [.hitRegion, .sufficientElementDescription, .trait, .elementDetection]
        )
    }

    @MainActor
    func testReducedMotionHebrewScrollDirectionRoundTrip() {
        let app = launchIsolatedApp(homePerekID: 2, reduceMotion: true)
        let dailyPerek = app.buttons["HomeDailyPerek"]
        XCTAssertTrue(dailyPerek.waitForExistence(timeout: 15))
        dailyPerek.tap()

        let reader = app.descendants(matching: .any).matching(identifier: "ReaderFlipBookScroll")
            .firstMatch
        XCTAssertTrue(reader.waitForExistence(timeout: 8))
        let curlBook = app.descendants(matching: .any).matching(identifier: "ReaderFlipBook")
            .firstMatch
        XCTAssertFalse(curlBook.exists)
        let source = reader.staticTexts["ReaderPerekSource"].firstMatch
        assertReaderSource(source, equals: "בראשית ב")
        verifySpreadPairing(app: app, flipBook: reader, source: source)

        dragHebrewTurn(on: reader, advancing: true)
        assertReaderSource(source, equals: "בראשית ג")
        verifySpreadPairing(app: app, flipBook: reader, source: source)

        dragHebrewTurn(on: reader, advancing: false)
        assertReaderSource(source, equals: "בראשית ב")
        verifySpreadPairing(app: app, flipBook: reader, source: source)

        dragHebrewTurn(on: reader, advancing: false)
        assertReaderSource(source, equals: "בראשית א")

        dragHebrewTurn(on: reader, advancing: false)
        assertReaderSourceRemains(source, equals: "בראשית א")
    }

    @MainActor
    private func assertReaderSourceRemains(
        _ source: XCUIElement,
        equals expected: String,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        let changed = NSPredicate(format: "label != %@", expected)
        let expectation = XCTNSPredicateExpectation(predicate: changed, object: source)
        XCTAssertEqual(
            XCTWaiter().wait(for: [expectation], timeout: 1.5),
            .timedOut,
            "Expected reader source to remain \(expected), saw \(source.label)",
            file: file,
            line: line
        )
    }

    @MainActor
    func testCalendarReaderAtAX5WithReduceMotion() {
        let app = launchIsolatedApp(
            homePerekID: 1, accessibilityTextSize: true, recitationFixture: true, reduceMotion: true)
        enterRecitationReader(app)

        let reader = app.descendants(matching: .any)["ReaderFlipBookScroll"].firstMatch
        XCTAssertTrue(reader.exists)
        XCTAssertFalse(app.descendants(matching: .any)["ReaderFlipBook"].firstMatch.exists)
        let source = reader.staticTexts["ReaderPerekSource"].firstMatch
        let pasuk = reader.staticTexts["ReaderFirstPasuk"].firstMatch
        assertHittable(source, "the AX5 reader source")
        XCTAssertEqual(source.label, "בראשית א")
        assertHittable(pasuk, "the AX5 first pasuk")
        XCTAssertEqual(pasuk.elementType, .staticText)
        XCTAssertTrue(pasuk.label.hasPrefix("א "))
        XCTAssertGreaterThan(pasuk.frame.height, 40)
        XCTAssertTrue(reader.frame.contains(pasuk.frame), "\(reader.frame) does not contain \(pasuk.frame)")

        let next = app.buttons["ReaderNextPerek"]
        let previous = app.buttons["ReaderPreviousPerek"]
        let play = app.buttons["ReaderRecitationPlayPause"]
        let stop = app.buttons["ReaderRecitationStop"]
        let speed = app.buttons["ReaderRecitationSpeed"]
        let selection = app.buttons["ReaderRecitationSelection"]
        assertReaderControl(next, label: "הפרק הבא", in: app)
        assertReaderControl(play, label: "נגן", in: app)
        assertReaderControl(speed, label: "מהירות קריינות", in: app)
        assertReaderControl(selection, label: "בחירת פסוקים", in: app)
        captureScreenshot(name: "reader-ax5-reduce-motion")

        selection.tap()
        pasuk.tap()
        XCTAssertTrue(pasuk.isSelected)
        selection.tap()
        play.tap()
        let playing = NSPredicate(format: "label == %@", "השהיה")
        expectation(for: playing, evaluatedWith: play)
        waitForExpectations(timeout: 5)
        assertReaderControl(stop, label: "עצירה", in: app)
        stop.tap()
        performProgrammaticTurn(source: source, nextButton: next)
        assertReaderSource(source, equals: "בראשית ב")
        assertReaderControl(previous, label: "הפרק הקודם", in: app)
        performProgrammaticTurn(source: source, nextButton: previous)
        XCTAssertEqual(source.label, "בראשית א")
    }

    @MainActor
    private func assertHittable(
        _ element: XCUIElement,
        _ description: String,
        timeout: TimeInterval = 5,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        let hittable = NSPredicate { _, _ in element.isHittable }
        let expectation = XCTNSPredicateExpectation(predicate: hittable, object: element)
        XCTAssertEqual(
            XCTWaiter().wait(for: [expectation], timeout: timeout),
            .completed,
            "Expected \(description) to become hittable",
            file: file,
            line: line
        )
    }

    @MainActor
    private func assertReaderControl(_ button: XCUIElement, label: String, in app: XCUIApplication) {
        assertHittable(button, label)
        XCTAssertEqual(button.elementType, .button, label)
        XCTAssertEqual(button.label, label)
        XCTAssertGreaterThanOrEqual(button.frame.width, 44, label)
        XCTAssertGreaterThanOrEqual(button.frame.height, 44, label)
        XCTAssertTrue(app.frame.contains(button.frame), label)
    }
}
