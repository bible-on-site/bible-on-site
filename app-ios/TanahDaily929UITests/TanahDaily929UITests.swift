import UIKit
import XCTest

final class TanahDaily929UITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    func testHomeShellLoadsWithAccessibleActions() throws {
        let app = launchIsolatedApp()

        XCTAssertTrue(app.buttons["HomeGlobalSearch"].waitForExistence(timeout: 15))
        XCTAssertTrue(app.buttons["HomePreferences"].exists)
        XCTAssertTrue(app.buttons["HomeDailyPerek"].exists)
        XCTAssertTrue(app.buttons["HomeIndex"].exists)
        captureScreenshot(name: "after-home-native-navigation")
    }

    @MainActor
    func testAdaptiveShellMatchesDeviceWidthClass() throws {
        let app = launchIsolatedApp()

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
        let app = launchIsolatedApp()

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

        app.buttons["PerekPickerCancel"].tap()
        XCTAssertTrue(app.buttons["HomeIndex"].waitForExistence(timeout: 5))
    }

    @MainActor
    func testPickerRowsMeetMinimumTouchTarget() throws {
        let app = launchIsolatedApp()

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

    @MainActor
    func testReaderFlipBookLoadsHebrewContentAndProgrammaticTurns() throws {
        let app = launchIsolatedApp()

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
        let initialSource = source.label
        let nextButton = app.buttons["ReaderNextPerek"]
        XCTAssertTrue(nextButton.waitForExistence(timeout: 5))
        nextButton.tap()

        let changedPredicate = NSPredicate(format: "label != %@", initialSource)
        expectation(for: changedPredicate, evaluatedWith: source)
        waitForExpectations(timeout: 5)
        captureScreenshot(name: "after-reader-flip-book-programmatic-turn")
    }

    @MainActor
    func testReaderSpreadPairsCompanionOnLeftOnlyInRegularWidth() throws {
        let app = launchIsolatedApp()

        let dailyPerek = app.buttons["HomeDailyPerek"]
        XCTAssertTrue(dailyPerek.waitForExistence(timeout: 15))
        dailyPerek.tap()

        let primary = app.descendants(matching: .any).matching(identifier: "ReaderPrimaryPane").firstMatch
        XCTAssertTrue(primary.waitForExistence(timeout: 8))
        let companion = app.descendants(matching: .any).matching(identifier: "ReaderCompanionPane").firstMatch
        if UIDevice.current.userInterfaceIdiom == .pad {
            XCTAssertTrue(companion.waitForExistence(timeout: 8))
            XCTAssertGreaterThan(primary.frame.minX, companion.frame.minX)
            let flipBook = app.descendants(matching: .any).matching(identifier: "ReaderFlipBook").firstMatch
            XCTAssertTrue(flipBook.exists)

            let source = app.descendants(matching: .any).matching(identifier: "ReaderPerekSource").firstMatch
            XCTAssertTrue(source.exists)
            let companionSource = app.descendants(matching: .any).matching(identifier: "ReaderCompanionPerekSource")
                .firstMatch
            XCTAssertTrue(companionSource.exists)
            XCTAssertEqual(companionSource.label, source.label)
            let initialSource = source.label
            dragTurn(on: flipBook, fromX: 0.98, toX: 0.08, velocity: 80, hold: 0)
            let turnedPredicate = NSPredicate(format: "label != %@", initialSource)
            expectation(for: turnedPredicate, evaluatedWith: source)
            waitForExpectations(timeout: 5)
            XCTAssertTrue(companion.waitForExistence(timeout: 3))
            XCTAssertGreaterThan(primary.frame.minX, companion.frame.minX)
            XCTAssertEqual(companionSource.label, source.label)
        } else {
            XCTAssertFalse(companion.exists)
            XCTAssertTrue(
                app.descendants(matching: .any).matching(identifier: "ReaderFlipBook").firstMatch.exists)
        }
        captureScreenshot(name: "after-reader-flip-book-adaptive-spread")
    }

    @MainActor
    func testReaderTurnTargetRestoresAfterRelaunch() throws {
        let app = launchIsolatedApp()

        let dailyPerek = app.buttons["HomeDailyPerek"]
        XCTAssertTrue(dailyPerek.waitForExistence(timeout: 15))
        dailyPerek.tap()
        let source = app.descendants(matching: .any).matching(identifier: "ReaderPerekSource").firstMatch
        XCTAssertTrue(source.waitForExistence(timeout: 8))
        let initialSource = source.label
        let nextButton = app.buttons["ReaderNextPerek"]
        XCTAssertTrue(nextButton.waitForExistence(timeout: 5))
        nextButton.tap()
        let changedPredicate = NSPredicate(format: "label != %@", initialSource)
        expectation(for: changedPredicate, evaluatedWith: source)
        waitForExpectations(timeout: 5)
        let turnedSource = source.label
        let turnedFirstPasuk = app.descendants(matching: .any).matching(identifier: "ReaderFirstPasuk").firstMatch
        XCTAssertTrue(turnedFirstPasuk.waitForExistence(timeout: 10))
        XCTAssertFalse(turnedFirstPasuk.label.isEmpty)

        app.terminate()
        app.launch()

        let restoredSource = app.descendants(matching: .any).matching(identifier: "ReaderPerekSource").firstMatch
        XCTAssertTrue(restoredSource.waitForExistence(timeout: 15))
        XCTAssertEqual(restoredSource.label, turnedSource)
    }

    @MainActor
    func testInteractiveFlipCancellationReportsCallback() throws {
        let app = launchIsolatedApp()

        let dailyPerek = app.buttons["HomeDailyPerek"]
        XCTAssertTrue(dailyPerek.waitForExistence(timeout: 15))
        dailyPerek.tap()

        let turnSurface = app.descendants(matching: .any).matching(identifier: "ReaderFlipBook").firstMatch
        XCTAssertTrue(turnSurface.waitForExistence(timeout: 8))

        dragTurn(on: turnSurface, fromX: 0.98, toX: 0.86, velocity: 20, hold: 0.2)
        let cancelled = app.descendants(matching: .any).matching(identifier: "FlipBookTurnCancelled").firstMatch
        if !cancelled.waitForExistence(timeout: 0.8) {
            dragTurn(on: turnSurface, fromX: 0.02, toX: 0.14, velocity: 20, hold: 0.2)
        }
        XCTAssertTrue(cancelled.waitForExistence(timeout: 3))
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

    private func launchIsolatedApp() -> XCUIApplication {
        let app = XCUIApplication()
        app.launchEnvironment["TANAH_UI_TEST_STATE_ID"] = UUID().uuidString
        app.launch()
        return app
    }

    private func captureScreenshot(name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
