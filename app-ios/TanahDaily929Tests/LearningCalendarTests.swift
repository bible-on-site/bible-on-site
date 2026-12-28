import Foundation
import TanahFeatureState
import XCTest

#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

final class LearningCalendarTests: XCTestCase {
    private let today = 5_784_0102  // Sunday

    func testMonthGridAlignsSundayAfterLeadingShabbatBlankAndOpensStudyDay() throws {
        let state = try makeCalendar()
        let weeks = state.weeks(for: state.month)
        XCTAssertTrue(weeks.allSatisfy { $0.count == 7 })
        XCTAssertEqual(weeks[0].prefix(6).compactMap { $0 }.count, 0)
        XCTAssertNil(weeks[0][6]?.readerTarget)
        let sunday = try XCTUnwrap(weeks[1][0])
        XCTAssertEqual(sunday.schedule.dateNumber, today)
        XCTAssertTrue(sunday.isToday)
        XCTAssertEqual(sunday.source, "בראשית א")
        XCTAssertEqual(sunday.schedule.status, .study)
        XCTAssertEqual(sunday.readerTarget, .calendar(perekID: 1, studyDateNumber: today))
    }

    func testReviewDaysPreserveBothDatesAndResolveToLastStudiedPerek() throws {
        let state = try makeCalendar()
        let week = state.weeks(for: state.month)[1]
        let friday = try XCTUnwrap(week[5])
        let shabbat = try XCTUnwrap(week[6])
        XCTAssertTrue(friday.sharesWeekendReview(with: shabbat))
        XCTAssertEqual(friday.schedule.reviewPerekIDs, [1, 2])
        XCTAssertEqual(friday.source, "בראשית ב")
        XCTAssertEqual(friday.readerTarget, .calendar(perekID: 2, studyDateNumber: 5_784_0107))
        XCTAssertEqual(shabbat.readerTarget, .calendar(perekID: 2, studyDateNumber: 5_784_0108))
    }

    func testReviewDayFormatsEveryPerekStudiedThatWeek() throws {
        let state = try makeCalendar()
        let week = state.weeks(for: state.month)[1]
        let sunday = try XCTUnwrap(week[0])
        XCTAssertTrue(sunday.reviewSources.isEmpty)
        let friday = try XCTUnwrap(week[5])
        XCTAssertEqual(friday.reviewSources, ["בראשית א", "בראשית ב"])
        XCTAssertEqual(friday.reviewSummary, "בראשית א, בראשית ב")
    }

    func testLeapYearMiniMonthsAndCycleMonthsAreChronological() throws {
        var state = try makeCalendar()
        state.setMode(.year)
        XCTAssertEqual(state.yearMonths.map(\.month), [1, 2, 3, 4, 5, 13, 14, 7, 8, 9, 10, 11, 12])
        for month in state.yearMonths {
            XCTAssertTrue((29...30).contains(state.weeks(for: month).flatMap { $0 }.compactMap { $0 }.count))
        }
        state.setMode(.cycle)
        XCTAssertEqual(state.cycleMonths.first, LearningCalendarMonth(dateNumber: state.cycle.startDate))
        XCTAssertEqual(state.cycleMonths.last, LearningCalendarMonth(dateNumber: state.cycle.endDate))
        let month = try XCTUnwrap(state.cycleMonths.last)
        state.selectMonth(month, showMonth: true)
        XCTAssertEqual(state.mode, .month)
        XCTAssertEqual(state.month, month)
    }

    func testPreviousNextTodayAndProjectedCycle() throws {
        var state = try makeCalendar()
        XCTAssertFalse(state.canMove(-1))
        state.move(1)
        XCTAssertEqual(state.month.month, 2)
        state.move(-1)
        XCTAssertEqual(state.month.month, 1)
        state.setMode(.year)
        state.move(1)
        XCTAssertEqual(state.month.year, 5_785)
        state.setMode(.cycle)
        state.move(1)
        XCTAssertTrue(state.cycle.projected)
        XCTAssertFalse(state.canMove(1))
        let first = try XCTUnwrap(state.cycleMonths.first)
        let date = state.cycle.startDate
        let projected = state.weeks(for: first).flatMap { $0 }.compactMap { $0 }.first {
            $0.schedule.dateNumber == date
        }
        XCTAssertEqual(projected?.schedule.projected, true)
        XCTAssertEqual(projected?.readerTarget, .calendar(perekID: 1, studyDateNumber: date))
        try state.goToToday(today)
        XCTAssertEqual(state.mode, .cycle)
        XCTAssertEqual(state.cycleNumber, 1)
        XCTAssertEqual(state.month.month, 1)
    }

    func testDrillingIntoSharedBoundaryMonthKeepsSelectedCycle() throws {
        let cycleThreeEnd = try HebrewDateCalendar.addingDays(
            2 * PerekSchedule.cycleSpanDays + PerekSchedule.cycleDays - 1, to: today
        )
        var state = try makeCalendar(viewingDate: cycleThreeEnd)
        XCTAssertEqual(state.cycleNumber, 3)
        let boundaryMonth = try XCTUnwrap(state.cycleMonths.last)
        state.setMode(.cycle)
        state.selectCycle(4)
        XCTAssertEqual(state.cycleMonths.first, boundaryMonth)
        state.selectMonth(boundaryMonth, showMonth: true)
        XCTAssertEqual(state.mode, .month)
        XCTAssertEqual(state.month, boundaryMonth)
        state.setMode(.cycle)
        XCTAssertEqual(state.cycleNumber, 4)
    }

    func testLeavingCycleModeResyncsPickerWithVisibleMonth() throws {
        for mode in [LearningCalendarMode.month, .year] {
            var state = try makeCalendar()
            let visibleMonth = state.month
            state.setMode(.cycle)
            state.selectCycle(2)
            XCTAssertEqual(state.cycleNumber, 2)
            XCTAssertFalse(state.cycleMonths.contains(visibleMonth))

            state.setMode(mode)
            XCTAssertEqual(state.month, visibleMonth)
            XCTAssertEqual(state.cycleNumber, 1)
        }
    }

    func testCycleThreePreviewOmitsCycleFourAssignmentsInSharedMonth() throws {
        let cycleThreeEnd = try HebrewDateCalendar.addingDays(
            2 * PerekSchedule.cycleSpanDays + PerekSchedule.cycleDays - 1, to: today
        )
        var state = try makeCalendar(viewingDate: cycleThreeEnd)
        state.setMode(.cycle)
        XCTAssertEqual(state.cycleNumber, 3)
        let boundaryMonth = try XCTUnwrap(state.cycleMonths.last)
        let unscoped = state.weeks(for: boundaryMonth).flatMap { $0 }.compactMap { $0 }
        let preview = state.weeks(for: boundaryMonth, inCycle: state.cycleNumber).flatMap { $0 }.compactMap { $0 }
        let neighbors = unscoped.filter { $0.schedule.cycle == 4 }
        XCTAssertTrue(neighbors.contains { $0.schedule.status == .study })
        XCTAssertTrue(neighbors.contains { $0.schedule.status == .review })
        XCTAssertEqual(preview.map(\.schedule.dateNumber), unscoped.map(\.schedule.dateNumber))
        for neighbor in neighbors {
            let day = try XCTUnwrap(preview.first { $0.schedule.dateNumber == neighbor.schedule.dateNumber })
            XCTAssertEqual(day.schedule.status, ScheduleDayStatus.none)
            XCTAssertNil(day.schedule.cycle)
            XCTAssertFalse(day.schedule.projected)
            XCTAssertNil(day.readerTarget)
            XCTAssertNil(day.source)
            XCTAssertTrue(day.reviewSources.isEmpty)
        }
        XCTAssertFalse(preview.filter { $0.schedule.cycle == 3 }.isEmpty)
        XCTAssertEqual(
            preview.filter { $0.schedule.cycle == 3 }.map(\.schedule),
            unscoped.filter { $0.schedule.cycle == 3 }.map(\.schedule)
        )
    }

    func testSelectingFinalYearClampsAMonthPastTheCutoffInsteadOfJumpingToAdar() throws {
        let cycleTwoStart = try HebrewDateCalendar.addingDays(PerekSchedule.cycleSpanDays, to: today)
        var state = try makeCalendar(viewingDate: cycleTwoStart)
        let last = try XCTUnwrap(state.months.last)
        let elul = try XCTUnwrap(state.months.first { $0.year == last.year - 1 && $0.month == 12 })
        XCTAssertFalse(state.months.contains { $0.year == last.year && $0.month == elul.month })
        XCTAssertTrue(state.months.contains { $0.year == last.year && [6, 14].contains($0.month) })

        state.selectMonth(elul)
        state.selectYear(last.year)
        XCTAssertEqual(state.month, last)
    }

    func testSelectingYearTranslatesAdarBetweenLeapAndOrdinaryYears() throws {
        var state = try makeCalendar()
        let adarI = try XCTUnwrap(state.months.first { $0.year == 5_784 && $0.month == 13 })
        state.selectMonth(adarI)
        state.selectYear(5_785)
        XCTAssertEqual(state.month, LearningCalendarMonth(dateNumber: 5_785_0601))
        state.selectYear(5_784)
        XCTAssertEqual(state.month, LearningCalendarMonth(dateNumber: 5_784_1401))
    }

    func testEmptyScheduleCannotLoadCalendar() {
        let catalog = PerekCatalog(entries: [], schedule: PerekSchedule(entries: []), displayCycle: 1)
        XCTAssertThrowsError(try LearningCalendarViewModel(catalog: catalog, today: today))
    }

    func testSelectedStudyDateWinsOverTodayAndFallsBackWhenItHasNoOverride() throws {
        let snapshot = try makeStarterResponseData(
            revision: "r1",
            articles: [
                StarterArticleFixture(id: 7, perekID: 1, priority: 1),
                StarterArticleFixture(id: 8, perekID: 9, priority: 1)
            ],
            overrides: [
                ArticleHebrewDateOverrideFixture(month: 3, day: 29, articleID: 7),
                ArticleHebrewDateOverrideFixture(month: 3, day: 30, articleID: 8)
            ]
        ).starter
        let today = 5_775_0329
        let schedule = makeSchedule(entries: [makeScheduleEntry(perekID: 1, cycle: 1, dateNumber: today)])
        for (selected, expected) in [(5_775_0330, 8), (5_775_0401, 7)] {
            XCTAssertEqual(
                StarterArticleCounting.articles(
                    snapshot: snapshot, perekID: 1, activeHebrewDateNumber: today, schedule: schedule,
                    selectedHebrewDateNumber: selected
                ).map(\.id),
                [expected]
            )
        }
    }

    private func makeCalendar(viewingDate: Int? = nil) throws -> LearningCalendarViewModel {
        let entries = try [today, today + 4].enumerated().map { index, date in
            try XCTUnwrap(PerekScheduleEntry(perekID: index + 1, cycle: 1, dateText: String(date)))
        }
        let perakim = entries.map { entry in
            PerekCatalogEntry(
                perekID: entry.perekID, seferID: 1, seferName: "בראשית", seferTanahUsName: "Genesis",
                perekNumber: entry.perekID, additional: nil, header: "", date: "",
                hebrewDate: "", hebrewDateNumeric: entry.dateNumber, tseit: ""
            )
        }
        return try LearningCalendarViewModel(
            catalog: PerekCatalog(entries: perakim, schedule: PerekSchedule(entries: entries), displayCycle: 1),
            today: viewingDate ?? today
        )
    }
}

extension LearningCalendarTests {
    func testPDFRequestUsesSelectedMonthYearAndCycle() throws {
        var state = try makeCalendar()
        XCTAssertEqual(state.pdfRequest?.artifactKey, "month:578401")
        let adar = try XCTUnwrap(state.months.first { $0.month == 14 })
        state.selectMonth(adar)
        XCTAssertEqual(state.pdfRequest?.artifactKey, "month:578414")
        state.setMode(.year)
        XCTAssertEqual(state.pdfRequest?.artifactKey, "year:5784")
        state.setMode(.cycle)
        let request = try XCTUnwrap(state.pdfRequest)
        XCTAssertEqual(request.artifactKey, "cycle:1")
        XCTAssertEqual(
            request.fallbackURL(website: "https://example.com/")?.absoluteString,
            "https://example.com/api/calendar-pdf?month=578414&view=cycle&cycle=1"
        )
    }

    func testPDFEligibilityStartsOneHebrewYearBeforeNextCycle() throws {
        var state = try makeCalendar()
        state.setMode(.cycle)
        state.selectCycle(2)
        XCTAssertNil(state.pdfRequest)

        let start = HebrewDateCalendar.parts(for: state.cycle.startDate)
        let opens = HebrewDateParts(year: start.year - 1, legacyMonth: start.legacyMonth, day: start.day).number
        try state.refreshToday(HebrewDateCalendar.addingDays(-1, to: opens))
        XCTAssertNil(state.pdfRequest)
        try state.refreshToday(opens)
        XCTAssertEqual(state.pdfRequest?.artifactKey, "cycle:2")

        try state.refreshToday(state.cycle.startDate)
        state.selectCycle(1)
        XCTAssertNil(state.pdfRequest)
    }

    func testOpenCalendarKeepsSelectedCycleAndUnlocksPDFAtJerusalemNightfall() throws {
        var state = try makeCalendar()
        state.setMode(.cycle)
        state.selectCycle(2)
        let start = HebrewDateCalendar.parts(for: state.cycle.startDate)
        let openingDate = HebrewDateParts(year: start.year - 1, legacyMonth: start.legacyMonth, day: start.day).number
        let previousDate = try HebrewDateCalendar.addingDays(-1, to: openingDate)
        let clock = JerusalemHebrewClock()
        let nightfall = clock.nextTzeit(after: try HebrewDateCalendar.gregorianDate(for: previousDate))
        try state.refreshToday(clock.tzeitAwareHebrewParts(at: nightfall).number)
        XCTAssertEqual(state.today, previousDate)
        XCTAssertNil(state.pdfRequest)

        try state.refreshToday(clock.tzeitAwareHebrewParts(at: nightfall.addingTimeInterval(1)).number)
        XCTAssertEqual(state.today, openingDate)
        XCTAssertEqual(state.mode, .cycle)
        XCTAssertEqual(state.cycleNumber, 2)
        XCTAssertEqual(state.pdfRequest?.artifactKey, "cycle:2")
    }

    func testPDFResolvesPublishedObjectUnderConfiguredAssetsPath() async throws {
        let request = try XCTUnwrap(makeCalendar().pdfRequest)
        let result = await request.resolve(assetsBase: "https://example.com/bucket") { manifest in
            XCTAssertEqual(
                manifest.url?.absoluteString, "https://example.com/bucket/generated/calendar-pdf/manifest.json")
            XCTAssertEqual(manifest.value(forHTTPHeaderField: "Cache-Control"), "no-cache, no-store")
            XCTAssertEqual(manifest.timeoutInterval, 5)
            return try pdfResponse(
                manifest,
                json: #"{"version":1,"artifacts":{"month:578401":{"object":"generated/calendar-pdf/month.pdf"}}}"#
            )
        }
        XCTAssertEqual(
            result,
            .published(try XCTUnwrap(URL(string: "https://example.com/bucket/generated/calendar-pdf/month.pdf")))
        )
    }

    func testPDFDistinguishesMissingObjectFromManifestAndNetworkFailures() async throws {
        let request = try XCTUnwrap(makeCalendar().pdfRequest)
        let fixtures: [(String, LearningCalendarPDFRequest.Resolution)] = [
            (#"{"version":1,"artifacts":{}}"#, .unavailable),
            (#"{"version":1,"artifacts":{"month:578401":null}}"#, .unavailable),
            (#"{"version":1,"artifacts":{"month:578401":{"object":"%2e%2e/elsewhere.pdf"}}}"#, .loadFailed),
            (#"{"version":2}"#, .loadFailed),
            ("not json", .loadFailed)
        ]
        for (json, expected) in fixtures {
            let result = await request.resolve(assetsBase: "https://example.com") {
                try pdfResponse($0, json: json)
            }
            XCTAssertEqual(result, expected, json)
        }
        let unavailable = await request.resolve(assetsBase: "https://example.com") {
            try pdfResponse($0, json: #"{"version":1}"#, status: 503)
        }
        XCTAssertEqual(unavailable, .loadFailed)
        let offline = await request.resolve(assetsBase: "https://example.com") { _ in
            throw URLError(.notConnectedToInternet)
        }
        XCTAssertEqual(offline, .loadFailed)
    }

    private func pdfResponse(_ request: URLRequest, json: String, status: Int = 200) throws -> (Data, URLResponse) {
        let url = try XCTUnwrap(request.url)
        let response = try XCTUnwrap(HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: nil))
        return (Data(json.utf8), response)
    }
}
