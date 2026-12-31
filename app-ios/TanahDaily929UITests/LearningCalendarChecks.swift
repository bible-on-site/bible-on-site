import XCTest

extension TanahDaily929UITests {
    @MainActor
    func testLearningCalendarModesNavigationAndReturningFromScheduledPerek() throws {
        let app = launchIsolatedApp()
        let calendar = app.buttons["HomeCalendar"]
        XCTAssertTrue(calendar.waitForExistence(timeout: 15))
        calendar.tap()

        let title = app.navigationBars["לוח לימוד יומי"]
        let period = app.staticTexts["CalendarPeriod"]
        XCTAssertTrue(title.waitForExistence(timeout: 5))
        XCTAssertTrue(period.waitForExistence(timeout: 8))
        let todayPeriod = period.label
        XCTAssertTrue(app.buttons["CalendarMonthPicker"].exists)
        XCTAssertTrue(app.buttons["CalendarYearPicker"].exists)
        XCTAssertTrue(app.buttons["CalendarCyclePicker"].exists)

        app.buttons["CalendarNextMonth"].tap()
        XCTAssertNotEqual(period.label, todayPeriod)
        app.buttons["CalendarPrevMonth"].tap()
        XCTAssertEqual(period.label, todayPeriod)
        app.buttons["CalendarPrevMonth"].tap()
        XCTAssertNotEqual(period.label, todayPeriod)
        app.buttons["CalendarToday"].tap()
        XCTAssertEqual(period.label, todayPeriod)
        captureScreenshot(name: "learning-calendar-month")

        app.buttons["CalendarModeYear"].tap()
        let yearMonth = app.buttons.matching(identifier: "CalendarYearMonth").firstMatch
        XCTAssertTrue(yearMonth.waitForExistence(timeout: 5))
        let selectedMonth = yearMonth.label
        captureScreenshot(name: "learning-calendar-year")
        yearMonth.tap()
        XCTAssertEqual(period.label, selectedMonth)

        app.buttons["CalendarModeCycle"].tap()
        let cycleMonth = app.buttons.matching(identifier: "CalendarCycleMonth").firstMatch
        XCTAssertTrue(cycleMonth.waitForExistence(timeout: 5))
        XCTAssertTrue(period.label.hasPrefix("מחזור "))
        captureScreenshot(name: "learning-calendar-cycle")
        let firstMonthOfCycle = cycleMonth.label
        cycleMonth.tap()
        XCTAssertEqual(period.label, firstMonthOfCycle)

        app.buttons["CalendarToday"].tap()
        app.buttons["CalendarPrevMonth"].tap()
        let openedMonth = period.label
        let day = app.buttons.matching(identifier: "CalendarScheduledDay").firstMatch
        XCTAssertTrue(day.waitForExistence(timeout: 5))
        let dayLabel = day.label
        day.tap()

        let source = app.descendants(matching: .any).matching(identifier: "ReaderPerekSource").firstMatch
        XCTAssertTrue(source.waitForExistence(timeout: 10))
        XCTAssertTrue(dayLabel.contains(source.label), "\(dayLabel) did not open \(source.label)")
        app.buttons["TopBarBackButton"].tap()
        XCTAssertTrue(title.waitForExistence(timeout: 5))
        XCTAssertEqual(period.label, openedMonth)
        XCTAssertTrue(day.exists)
    }

    @MainActor
    func testLearningCalendarPDFHandsOffPublishedCycle() throws {
        let entries = (1...20).map { #""cycle:\#($0)":{"object":"generated/calendar-pdf/cycle-\#($0).pdf"}"# }
        let app = launchCalendarPDF(manifest: #"{"version":1,"artifacts":{"# + entries.joined(separator: ",") + "}}")
        let period = app.staticTexts["CalendarPeriod"]
        let cycle = try XCTUnwrap(period.label.split(separator: " ").dropFirst().first.flatMap { Int($0) })
        let download = app.buttons["CalendarDownloadPdf"]
        XCTAssertTrue(download.isEnabled)
        captureScreenshot(name: "learning-calendar-pdf-export-ready")
        download.tap()
        let opened = app.staticTexts["CalendarPdfOpenedURL"]
        XCTAssertTrue(opened.waitForExistence(timeout: 5))
        XCTAssertEqual(opened.label, "https://example.com/bucket/generated/calendar-pdf/cycle-\(cycle).pdf")
        XCTAssertFalse(app.alerts.firstMatch.exists)
    }

    @MainActor
    func testLearningCalendarPDFExplainsMissingArtifactAndOffersWebsite() {
        let app = launchCalendarPDF(manifest: #"{"version":1,"artifacts":{}}"#)
        app.buttons["CalendarDownloadPdf"].tap()
        let alert = app.alerts.firstMatch
        XCTAssertTrue(alert.staticTexts["קובץ ה-PDF לתקופה זו טרם פורסם"].waitForExistence(timeout: 5))
        captureScreenshot(name: "learning-calendar-pdf-unavailable-explained")
        XCTAssertFalse(app.staticTexts["CalendarPdfOpenedURL"].exists)
        alert.buttons["פתיחה באתר"].tap()
        let opened = app.staticTexts["CalendarPdfOpenedURL"]
        XCTAssertTrue(opened.waitForExistence(timeout: 5))
        XCTAssertTrue(opened.label.hasPrefix("http://localhost:3001/api/calendar-pdf?month="), opened.label)
        XCTAssertTrue(opened.label.contains("&view=cycle&cycle="), opened.label)
    }

    @MainActor
    func testLearningCalendarPDFExplainsManifestNetworkFailureAndCanRetry() {
        let app = launchCalendarPDF(manifest: "")
        let download = app.buttons["CalendarDownloadPdf"]
        download.tap()
        let alert = app.alerts.firstMatch
        let message = alert.staticTexts["לא ניתן לבדוק את זמינות קובץ ה-PDF כרגע"]
        XCTAssertTrue(message.waitForExistence(timeout: 5))
        captureScreenshot(name: "learning-calendar-pdf-network-failure")
        alert.buttons["סגירה"].tap()
        XCTAssertTrue(download.isEnabled)
        download.tap()
        XCTAssertTrue(message.waitForExistence(timeout: 5))
        XCTAssertFalse(app.staticTexts["CalendarPdfOpenedURL"].exists)
    }

    @MainActor
    private func launchCalendarPDF(manifest: String) -> XCUIApplication {
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication()
        app.launchEnvironment["TANAH_UI_TEST_STATE_ID"] = UUID().uuidString
        app.launchEnvironment["TANAH_UI_TEST_OFFLINE"] = "1"
        app.launchEnvironment["TANAH_UI_TEST_CALENDAR_PDF_MANIFEST"] = manifest
        app.launchEnvironment["ASSETS_BASE_URL"] = "https://example.com/bucket"
        app.launch()
        let calendar = app.buttons["HomeCalendar"]
        XCTAssertTrue(calendar.waitForExistence(timeout: 15))
        calendar.tap()
        let cycle = app.buttons["CalendarModeCycle"]
        XCTAssertTrue(cycle.waitForExistence(timeout: 8))
        cycle.tap()
        return app
    }
}
