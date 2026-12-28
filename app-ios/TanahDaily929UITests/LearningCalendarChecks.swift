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
}
