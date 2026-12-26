import Foundation
import TanahFeatureState
import XCTest

final class HebrewCalendarScheduleTests: XCTestCase {
    func testHebrewNumeralsUseGematriaAndSpecialTensForms() {
        XCTAssertEqual(HebrewNumerals.letters(for: 0), "")
        XCTAssertEqual(HebrewNumerals.letters(for: 1), "א")
        XCTAssertEqual(HebrewNumerals.letters(for: 14), "יד")
        XCTAssertEqual(HebrewNumerals.letters(for: 15), "טו")
        XCTAssertEqual(HebrewNumerals.letters(for: 16), "טז")
        XCTAssertEqual(HebrewNumerals.letters(for: 18), "יח")
        XCTAssertEqual(HebrewNumerals.letters(for: 119), "קיט")
        XCTAssertEqual(HebrewNumerals.letters(for: 784), "תשפד")
        XCTAssertEqual(HebrewNumerals.letters(for: 929), "תתקכט")
    }

    func testLeapYearLegacyMonthMappingRoundTripsDatabaseNumbering() throws {
        XCTAssertTrue(HebrewDateCalendar.isLeapYear(5_784))
        XCTAssertEqual(HebrewDateCalendar.calendarMonth(year: 5_784, legacyMonth: 13), 6)
        XCTAssertEqual(HebrewDateCalendar.calendarMonth(year: 5_784, legacyMonth: 14), 7)
        XCTAssertEqual(HebrewDateCalendar.calendarMonth(year: 5_784, legacyMonth: 7), 8)
        XCTAssertEqual(HebrewDateCalendar.legacyMonth(year: 5_784, calendarMonth: 6), 13)
        XCTAssertEqual(HebrewDateCalendar.legacyMonth(year: 5_784, calendarMonth: 7), 14)

        let adarII = HebrewDateParts(year: 5_784, legacyMonth: 14, day: 2)
        let gregorian = try HebrewDateCalendar.gregorianDate(for: adarII)
        XCTAssertEqual(
            HebrewDateCalendar.parts(from: gregorian),
            adarII
        )
        XCTAssertEqual(adarII.number, 5_784_1402)
    }

    func testCommonYearLegacyMonthMappingRoundTripsDatabaseNumbering() throws {
        XCTAssertFalse(HebrewDateCalendar.isLeapYear(5_786))
        XCTAssertEqual(HebrewDateCalendar.calendarMonth(year: 5_786, legacyMonth: 6), 7)
        XCTAssertEqual(HebrewDateCalendar.calendarMonth(year: 5_786, legacyMonth: 7), 8)
        XCTAssertEqual(HebrewDateCalendar.calendarMonth(year: 5_786, legacyMonth: 12), 13)
        XCTAssertEqual(HebrewDateCalendar.legacyMonth(year: 5_786, calendarMonth: 7), 6)
        XCTAssertEqual(HebrewDateCalendar.legacyMonth(year: 5_786, calendarMonth: 8), 7)
        XCTAssertEqual(HebrewDateCalendar.legacyMonth(year: 5_786, calendarMonth: 13), 12)

        for legacyMonth in [6, 7, 12] {
            let parts = HebrewDateParts(year: 5_786, legacyMonth: legacyMonth, day: 1)
            let gregorian = try HebrewDateCalendar.gregorianDate(for: parts)
            XCTAssertEqual(HebrewDateCalendar.parts(from: gregorian), parts)
        }
    }

    func testCommonYearClockAndAdarScheduleRowsUseDatabaseNumbering() throws {
        var calendar = Calendar(identifier: .gregorian)
        let jerusalem = try XCTUnwrap(TimeZone(identifier: "Asia/Jerusalem"))
        calendar.timeZone = jerusalem
        let march22Noon = try XCTUnwrap(
            calendar.date(from: DateComponents(year: 2_026, month: 3, day: 22, hour: 12))
        )
        XCTAssertEqual(
            HebrewDateCalendar.parts(from: march22Noon, timeZone: jerusalem),
            HebrewDateParts(year: 5_786, legacyMonth: 7, day: 4)
        )

        let adarFirst = try XCTUnwrap(
            PerekScheduleEntry(perekID: 140, cycle: 1, dateText: "57860601")
        )
        let adarSecond = try XCTUnwrap(
            PerekScheduleEntry(perekID: 141, cycle: 1, dateText: "57860602")
        )
        XCTAssertEqual(adarSecond.gregorianDayIndex - adarFirst.gregorianDayIndex, 1)
    }

    func testGregorianConversionWeekdayAndInvalidDatesMatchContract() throws {
        let roshHashanah5784 = try HebrewDateCalendar.gregorianDate(for: 5_784_0101)
        var utcGregorian = Calendar(identifier: .gregorian)
        utcGregorian.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 0))
        let components = utcGregorian.dateComponents([.year, .month, .day], from: roshHashanah5784)
        XCTAssertEqual(components.year, 2_023)
        XCTAssertEqual(components.month, 9)
        XCTAssertEqual(components.day, 16)
        XCTAssertEqual(try HebrewDateCalendar.dayOfWeek(for: 5_784_0101), 6)
        XCTAssertThrowsError(try HebrewDateCalendar.gregorianDate(for: 5_783_0630)) { error in
            XCTAssertEqual(error as? HebrewDateConversionError, .invalidDate)
        }
    }

    func testJerusalemClockAdvancesTheLearningDateOnlyAfterTzeit() throws {
        func jerusalemInstant(year: Int, month: Int, day: Int, hour: Int, minute: Int) throws -> Date {
            var calendar = Calendar(identifier: .gregorian)
            calendar.timeZone = try XCTUnwrap(TimeZone(identifier: "Asia/Jerusalem"))
            return try XCTUnwrap(
                calendar.date(
                    from: DateComponents(
                        year: year,
                        month: month,
                        day: day,
                        hour: hour,
                        minute: minute
                    )))
        }

        let noon = try jerusalemInstant(year: 2_024, month: 3, day: 12, hour: 12, minute: 0)
        let lateNight = try jerusalemInstant(year: 2_024, month: 3, day: 12, hour: 23, minute: 30)
        let noonClock = JerusalemHebrewClock(now: { noon })
        let lateClock = JerusalemHebrewClock(now: { lateNight })

        XCTAssertEqual(noonClock.todayDateNumber(), 5_784_1402)
        XCTAssertEqual(lateClock.todayDateNumber(), 5_784_1403)
        XCTAssertEqual(noonClock.todayHebrewMonthDay().month, 14)
        XCTAssertEqual(noonClock.todayHebrewMonthDay().day, 2)
        XCTAssertEqual(lateClock.todayHebrewMonthDay().month, 14)
        XCTAssertEqual(lateClock.todayHebrewMonthDay().day, 3)
    }

    func testConfirmedScheduleResolvesStudyAndWholeWeekReviewDays() throws {
        let schedule = makeSchedule(entries: cycleNineOpeningEntries())
        let exact = try schedule.resolveDay(5_803_0921)
        XCTAssertEqual(exact.status, .study)
        XCTAssertEqual(exact.perekID, 2)
        XCTAssertFalse(exact.projected)

        for reviewDate in [5_803_0925, 5_803_0926] {
            let review = try schedule.resolveDay(reviewDate)
            XCTAssertEqual(review.status, .review)
            XCTAssertEqual(review.perekID, 5)
            XCTAssertEqual(review.reviewPerekIDs, [1, 2, 3, 4, 5])
            XCTAssertEqual(review.cycle, 9)
        }

        let nextSunday = try schedule.resolveDay(5_803_0927)
        XCTAssertEqual(nextSunday.status, .study)
        XCTAssertEqual(nextSunday.perekID, 6)
    }

    func testCycleLookupHonorsGapsAndProjectsOnThe1302DayCadence() throws {
        let schedule = makeSchedule(entries: cycleNineOpeningEntries())
        let cycleNine = try XCTUnwrap(schedule.cycleForDate(5_803_0920))
        XCTAssertEqual(cycleNine.number, 9)
        XCTAssertEqual(cycleNine.startDate, 5_803_0920)
        XCTAssertFalse(cycleNine.projected)

        // With only cycle 9 confirmed, the three dates after its 1299-day
        // extent are an inter-cycle gap. The next start is the established
        // 1302-day cadence, also present as cycle 10 in the bundled database.
        let lastCycleDay = try HebrewDateCalendar.addingDays(PerekSchedule.cycleDays - 1, to: 5_803_0920)
        XCTAssertNil(try schedule.cycleForDate(HebrewDateCalendar.addingDays(1, to: lastCycleDay)))
        let upcoming = try schedule.cycleForDateOrUpcoming(
            HebrewDateCalendar.addingDays(1, to: lastCycleDay)
        )
        XCTAssertEqual(upcoming.number, 10)
        XCTAssertEqual(upcoming.startDate, 5_807_0422)
        XCTAssertTrue(upcoming.projected)
    }

    func testProjectedCycleUsesSundayThroughThursdayStudyAndWeekendReview() throws {
        let schedule = makeSchedule(entries: cycleNineOpeningEntries())
        let projectedStart = try schedule.resolveDay(5_807_0422)
        XCTAssertEqual(projectedStart.status, .study)
        XCTAssertEqual(projectedStart.perekID, 1)
        XCTAssertEqual(projectedStart.cycle, 10)
        XCTAssertTrue(projectedStart.projected)

        let projectedFriday = try schedule.resolveDay(
            HebrewDateCalendar.addingDays(5, to: 5_807_0422)
        )
        XCTAssertEqual(projectedFriday.status, .review)
        XCTAssertEqual(projectedFriday.perekID, 5)
        XCTAssertEqual(projectedFriday.reviewPerekIDs, [1, 2, 3, 4, 5])
    }

    func testInvalidCycleNumbersAndUnloadedScheduleInputAreRejected() throws {
        let schedule = makeSchedule(entries: cycleNineOpeningEntries())
        XCTAssertThrowsError(try schedule.cycle(number: 0)) { error in
            XCTAssertEqual(error as? PerekScheduleError, .invalidCycleNumber)
        }
        XCTAssertNil(try PerekSchedule(entries: []).cycleForDate(5_803_0920))
    }

    private func cycleNineOpeningEntries() -> [PerekScheduleEntry] {
        [
            makeScheduleEntry(perekID: 1, cycle: 9, dateNumber: 5_803_0920),
            makeScheduleEntry(perekID: 2, cycle: 9, dateNumber: 5_803_0921),
            makeScheduleEntry(perekID: 3, cycle: 9, dateNumber: 5_803_0922),
            makeScheduleEntry(perekID: 4, cycle: 9, dateNumber: 5_803_0923),
            makeScheduleEntry(perekID: 5, cycle: 9, dateNumber: 5_803_0924),
            makeScheduleEntry(perekID: 6, cycle: 9, dateNumber: 5_803_0927),
            makeScheduleEntry(perekID: 7, cycle: 9, dateNumber: 5_803_0928)
        ]
    }
}
