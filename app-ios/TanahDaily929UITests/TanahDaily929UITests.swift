import UIKit
import XCTest

final class TanahDaily929UITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    func testHomeShellNavigationAndEdgeSwipeRemainAccessible() throws {
        let app = launchIsolatedApp(starterSnapshot: Self.articleSnapshot)

        XCTAssertTrue(app.buttons["HomeGlobalSearch"].waitForExistence(timeout: 15))
        XCTAssertTrue(app.buttons["HomePreferences"].exists)
        XCTAssertTrue(app.buttons["HomeDailyPerek"].exists)
        XCTAssertTrue(app.buttons["HomeIndex"].exists)
        XCTAssertFalse(app.buttons["HomeMasora"].exists)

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

        let termsButton = app.buttons["HomeTerms"]
        XCTAssertTrue(termsButton.waitForExistence(timeout: 5))
        tapWhenNavigationIdle(termsButton, in: app)

        XCTAssertTrue(app.navigationBars["תנאי שימוש ופרטיות"].waitForExistence(timeout: 5))
        captureScreenshot(name: "after-destination-native-navigation")
        let backButton = app.buttons["TopBarBackButton"]
        XCTAssertTrue(backButton.waitForExistence(timeout: 5))
        let homeButton = app.buttons["TopBarHomeButton"]
        XCTAssertTrue(homeButton.exists)

        tapWhenNavigationIdle(homeButton, in: app)
        XCTAssertTrue(app.buttons["HomeGlobalSearch"].waitForExistence(timeout: 5))

        let searchButton = app.buttons["HomeGlobalSearch"]
        tapWhenNavigationIdle(searchButton, in: app)
        XCTAssertTrue(app.navigationBars["חיפוש"].waitForExistence(timeout: 5))
        XCTAssertTrue(backButton.waitForExistence(timeout: 5))
        tapWhenNavigationIdle(backButton, in: app)
        XCTAssertTrue(app.buttons["HomeDailyPerek"].waitForExistence(timeout: 5))

        tapWhenNavigationIdle(searchButton, in: app)
        XCTAssertTrue(app.navigationBars["חיפוש"].waitForExistence(timeout: 5))
        // UIKit's interactive-pop recognizer vetoes the swipe until the push settles.
        waitForInteractivePopReadiness(in: app)
        let window = app.windows.firstMatch
        let trailingEdge = window.coordinate(withNormalizedOffset: CGVector(dx: 0.995, dy: 0.5))
        // UIKit correctly cancels a shallow interactive pop. Drive past its
        // commit region; 55% of a compact phone is only about 176 points.
        let inward = window.coordinate(withNormalizedOffset: CGVector(dx: 0.18, dy: 0.5))
        trailingEdge.press(forDuration: 0.05, thenDragTo: inward)

        XCTAssertTrue(app.buttons["HomeDailyPerek"].waitForExistence(timeout: 5))
        captureScreenshot(name: "after-detail-edge-swipe-home")

        verifyPreferencesUpdateMasoraTile(app: app)
        verifySearchResultNavigation(app: app)
        verifyNativeCatalogLists(app: app)
        verifyArticleAccessibilityIdentifiers(app: app)
    }

    @MainActor
    func testIndexPickerChromeAndRowsMeetNativeAccessibilityContract() throws {
        let app = launchIsolatedApp()

        let indexButton = app.buttons["HomeIndex"]
        XCTAssertTrue(indexButton.waitForExistence(timeout: 15))
        indexButton.tap()

        XCTAssertTrue(app.navigationBars["בחירת פרק"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["PerekPickerCancel"].exists)
        XCTAssertTrue(app.buttons["PerekPickerConfirm"].exists)
        let popup = app.descendants(matching: .any).matching(identifier: "PerekPickerPopup").firstMatch
        XCTAssertTrue(popup.waitForExistence(timeout: 15))
        captureScreenshot(name: "after-picker-native-sheet")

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

        app.buttons["PerekPickerCancel"].tap()
        XCTAssertTrue(app.buttons["HomeIndex"].waitForExistence(timeout: 5))
    }

    @MainActor
    func testReaderFlipBookTurnsSpreadCancellationAndRestoration() throws {
        let app = launchIsolatedApp(homePerekID: 1, masoraMenuEnabled: true)

        let dailyPerek = app.buttons["HomeDailyPerek"]
        XCTAssertTrue(dailyPerek.waitForExistence(timeout: 15))
        dailyPerek.tap()

        let flipBook = app.descendants(matching: .any).matching(identifier: "ReaderFlipBook").firstMatch
        XCTAssertTrue(flipBook.waitForExistence(timeout: 8))
        let firstPasuk = app.descendants(matching: .any).matching(identifier: "ReaderFirstPasuk").firstMatch
        XCTAssertTrue(firstPasuk.waitForExistence(timeout: 15))
        XCTAssertFalse(firstPasuk.label.isEmpty)
        captureScreenshot(name: "after-reader-flip-book-hebrew-content")

        let source = app.descendants(matching: .any).matching(identifier: "ReaderPerekSource").firstMatch
        XCTAssertTrue(source.exists)
        let nextButton = app.buttons["ReaderNextPerek"]
        performProgrammaticTurn(source: source, nextButton: nextButton)
        captureScreenshot(name: "after-reader-flip-book-programmatic-turn")

        let primary = app.descendants(matching: .any).matching(identifier: "ReaderPrimaryPane").firstMatch
        XCTAssertTrue(primary.waitForExistence(timeout: 8))
        let companion = app.descendants(matching: .any).matching(identifier: "ReaderCompanionPane").firstMatch
        verifyAdaptiveSpread(
            app: app,
            flipBook: flipBook,
            source: source,
            primary: primary,
            companion: companion
        )
        captureScreenshot(name: "after-reader-flip-book-adaptive-spread")

        verifyInteractiveCancellation(app: app, flipBook: flipBook, source: source)
        verifyRestoration(app: app, source: source, nextButton: nextButton)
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

    // The reader uses the detail width left after the sidebar. Narrow iPads use the sheet too.
    @MainActor
    private func expectsSpread(in flipBook: XCUIElement) -> Bool {
        UIDevice.current.userInterfaceIdiom == .pad && flipBook.frame.width >= 800
    }

    @MainActor
    private func verifyAdaptiveSpread(
        app: XCUIApplication,
        flipBook: XCUIElement,
        source: XCUIElement,
        primary: XCUIElement,
        companion: XCUIElement
    ) {
        if expectsSpread(in: flipBook) {
            XCTAssertFalse(app.buttons["ReaderCompanionOpen"].exists)
            XCTAssertTrue(companion.waitForExistence(timeout: 8))
            XCTAssertGreaterThan(primary.frame.minX, companion.frame.minX)
            let companionSource = app.descendants(matching: .any).matching(identifier: "ReaderCompanionPerekSource")
                .firstMatch
            XCTAssertTrue(companionSource.exists)
            XCTAssertEqual(companionSource.label, source.label)
            let spreadInitialSource = source.label
            dragTurn(on: flipBook, fromX: 0.98, toX: 0.08, velocity: 80, hold: 0)
            let turnedPredicate = NSPredicate(format: "label != %@", spreadInitialSource)
            expectation(for: turnedPredicate, evaluatedWith: source)
            waitForExpectations(timeout: 5)
            XCTAssertTrue(companion.waitForExistence(timeout: 3))
            XCTAssertGreaterThan(primary.frame.minX, companion.frame.minX)
            XCTAssertEqual(companionSource.label, source.label)
        } else {
            XCTAssertFalse(companion.exists)
            verifyCompactCompanionAccess(app: app)
        }
    }

    @MainActor
    private func verifyCompactCompanionAccess(app: XCUIApplication) {
        let openButton = app.buttons["ReaderCompanionOpen"]
        XCTAssertTrue(openButton.waitForExistence(timeout: 5))
        openButton.tap()

        let companion = app.descendants(matching: .any).matching(identifier: "ReaderCompanionPane").firstMatch
        XCTAssertTrue(companion.waitForExistence(timeout: 8))
        captureScreenshot(name: "after-reader-compact-companion-sheet")

        app.buttons["ReaderCompanionClose"].tap()
        XCTAssertTrue(app.buttons["ReaderNextPerek"].waitForExistence(timeout: 5))
    }

    @MainActor
    private func verifyInteractiveCancellation(app: XCUIApplication, flipBook: XCUIElement, source: XCUIElement) {
        let originalSource = source.label
        let companion = app.descendants(matching: .any).matching(identifier: "ReaderCompanionPerekSource").firstMatch
        let paired = companion.exists
        dragTurn(on: flipBook, fromX: 0.98, toX: 0.86, velocity: 20, hold: 0.2)
        let cancelled = app.descendants(matching: .any).matching(identifier: "FlipBookTurnCancelled").firstMatch
        if !cancelled.waitForExistence(timeout: 0.8) {
            dragTurn(on: flipBook, fromX: 0.02, toX: 0.14, velocity: 20, hold: 0.2)
        }
        XCTAssertTrue(cancelled.waitForExistence(timeout: 3))
        XCTAssertEqual(source.label, originalSource)
        if paired {
            XCTAssertTrue(companion.exists)
            XCTAssertEqual(companion.label, originalSource)
        }
    }

    @MainActor
    private func verifyRestoration(app: XCUIApplication, source: XCUIElement, nextButton: XCUIElement) {
        performProgrammaticTurn(source: source, nextButton: nextButton)
        let turnedSource = source.label
        let turnedFirstPasuk = app.descendants(matching: .any).matching(identifier: "ReaderFirstPasuk").firstMatch
        XCTAssertTrue(turnedFirstPasuk.waitForExistence(timeout: 10))
        XCTAssertFalse(turnedFirstPasuk.label.isEmpty)

        app.terminate()
        app.launch()

        let restoredSource = app.descendants(matching: .any).matching(identifier: "ReaderPerekSource").firstMatch
        XCTAssertTrue(restoredSource.waitForExistence(timeout: 15))
        XCTAssertEqual(restoredSource.label, turnedSource)
        verifyParashaReaderEntry(app: app)
        verifyMasoraReaderEntry(app: app)
    }

    @MainActor
    private func verifyParashaReaderEntry(app: XCUIApplication) {
        let homeButton = app.buttons["TopBarHomeButton"]
        XCTAssertTrue(homeButton.waitForExistence(timeout: 5))
        homeButton.tap()

        let parashaTile = app.buttons["HomeParasha"]
        XCTAssertTrue(parashaTile.waitForExistence(timeout: 8))
        parashaTile.tap()

        let firstUnit = app.buttons.matching(identifier: "ParashaListUnit").firstMatch
        XCTAssertTrue(firstUnit.waitForExistence(timeout: 15))
        captureScreenshot(name: "after-parasha-list")
        firstUnit.tap()

        let firstPasuk = app.descendants(matching: .any).matching(identifier: "ReadingUnitFirstPasuk").firstMatch
        XCTAssertTrue(firstPasuk.waitForExistence(timeout: 15))
        XCTAssertFalse(firstPasuk.label.isEmpty)
        captureScreenshot(name: "after-parasha-reader-first-unit")
    }

    private func dragTurn(
        on surface: XCUIElement,
        fromX: Double,
        toX: Double,
        velocity: XCUIGestureVelocity,
        hold: TimeInterval
    ) {
        let start = surface.coordinate(withNormalizedOffset: CGVector(dx: fromX, dy: 0.48))
        let end = surface.coordinate(withNormalizedOffset: CGVector(dx: toX, dy: 0.48))
        start.press(forDuration: 0.1, thenDragTo: end, withVelocity: velocity, thenHoldForDuration: hold)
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

extension TanahDaily929UITests {
    @MainActor
    private func waitForInteractivePopReadiness(in app: XCUIApplication) {
        let probe = app.descendants(matching: .any).matching(identifier: "ShellNavigationInteractionProbe").firstMatch
        let readiness = NSPredicate(format: "value == %@", "interactive-pop-ready")
        expectation(for: readiness, evaluatedWith: probe)
        waitForExpectations(timeout: 5)
    }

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
    private func verifySearchResultNavigation(app: XCUIApplication) {
        tapWhenNavigationIdle(app.buttons["HomeGlobalSearch"], in: app)
        let input = app.textFields["HomeSearchInput"]
        XCTAssertTrue(input.waitForExistence(timeout: 5))
        waitForNavigationIdle(in: app)
        let termsResult = app.buttons["SearchResult-terms"]
        XCTAssertFalse(termsResult.exists)
        input.tap()
        input.typeText("terms\n")
        XCTAssertTrue(termsResult.waitForExistence(timeout: 5))
        captureScreenshot(name: "after-search-query-results")
        tapWhenNavigationIdle(termsResult, in: app)
        XCTAssertTrue(app.navigationBars["תנאי שימוש ופרטיות"].waitForExistence(timeout: 5))
        tapWhenNavigationIdle(app.buttons["TopBarHomeButton"], in: app)
    }

    @MainActor
    private func verifyNativeCatalogLists(app: XCUIApplication) {
        let moadim = app.buttons["HomeMoadim"]
        XCTAssertTrue(moadim.waitForExistence(timeout: 5))
        tapWhenNavigationIdle(moadim, in: app)
        XCTAssertTrue(app.scrollViews["MoadimList"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["MoadimListRetry"].exists, app.buttons.debugDescription)
        captureScreenshot(name: "after-native-moadim-list-offline")
        tapWhenNavigationIdle(app.buttons["TopBarBackButton"], in: app)

        let authors = app.buttons["HomeAuthors"]
        XCTAssertTrue(authors.waitForExistence(timeout: 5))
        tapWhenNavigationIdle(authors, in: app)
        XCTAssertTrue(app.textFields["AuthorsSearchInput"].waitForExistence(timeout: 5))
        captureScreenshot(name: "after-native-authors-list")
    }

    @MainActor
    private func verifyMasoraReaderEntry(app: XCUIApplication) {
        let homeButton = app.buttons["TopBarHomeButton"]
        XCTAssertTrue(homeButton.waitForExistence(timeout: 5))
        homeButton.tap()

        let masoraTile = app.buttons["HomeMasora"]
        XCTAssertTrue(masoraTile.waitForExistence(timeout: 8))
        masoraTile.tap()

        let firstUnit = app.buttons.matching(identifier: "MasoraListUnit").firstMatch
        XCTAssertTrue(firstUnit.waitForExistence(timeout: 15))
        XCTAssertTrue(app.descendants(matching: .any).matching(identifier: "MasoraSeferPicker").firstMatch.exists)
        captureScreenshot(name: "after-masora-list")
        firstUnit.tap()

        let firstPasuk = app.descendants(matching: .any).matching(identifier: "MasoraUnitFirstPasuk").firstMatch
        XCTAssertTrue(firstPasuk.waitForExistence(timeout: 15))
        XCTAssertFalse(firstPasuk.label.isEmpty)
        let closingBreak = app.descendants(matching: .any).matching(identifier: "MasoraClosingBreak").firstMatch
        XCTAssertTrue(closingBreak.exists)
        XCTAssertEqual(closingBreak.label, "פרשה פתוחה")
        captureScreenshot(name: "after-masora-reader-first-unit")

        let masoraReader = app.descendants(matching: .any).matching(identifier: "ReaderFlipBook").firstMatch
        XCTAssertTrue(masoraReader.exists)
        if !expectsSpread(in: masoraReader) {
            app.buttons["ReaderCompanionOpen"].tap()
            let companionHeading = app.staticTexts["MasoraUnitCompanionHeading"]
            XCTAssertTrue(companionHeading.waitForExistence(timeout: 5))
            app.buttons["ReaderCompanionClose"].tap()
        }

        let heading = app.descendants(matching: .any).matching(identifier: "MasoraUnitHeading").firstMatch
        let nextButton = app.buttons["ReaderNextUnit"]
        XCTAssertEqual(nextButton.label, "היחידה הבאה")
        performProgrammaticTurn(source: heading, nextButton: nextButton)
        captureScreenshot(name: "after-masora-reader-unit-turn")
    }
}
