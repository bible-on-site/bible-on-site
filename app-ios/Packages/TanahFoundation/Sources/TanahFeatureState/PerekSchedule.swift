import Foundation

public enum PerekScheduleError: Error, Equatable, Sendable {
    case invalidCycleNumber
    case missingConfirmedCycleData
    case invalidDate
}

public struct PerekScheduleEntry: Equatable, Sendable {
    public let perekID: Int
    public let cycle: Int
    public let dateNumber: Int
    public let gregorianDayIndex: Int

    public init?(perekID: Int, cycle: Int, dateText: String) {
        guard dateText.count == 8,
            let dateNumber = Int(dateText),
            let dayIndex = try? HebrewDateCalendar.dayIndex(for: dateNumber)
        else {
            return nil
        }
        self.init(perekID: perekID, cycle: cycle, dateNumber: dateNumber, gregorianDayIndex: dayIndex)
    }

    public init(perekID: Int, cycle: Int, dateNumber: Int, gregorianDayIndex: Int) {
        self.perekID = perekID
        self.cycle = cycle
        self.dateNumber = dateNumber
        self.gregorianDayIndex = gregorianDayIndex
    }
}

public struct StudyCycle: Equatable, Sendable {
    public let number: Int
    public let startDate: Int
    public let endDate: Int
    public let projected: Bool

    public init(number: Int, startDate: Int, endDate: Int, projected: Bool) {
        self.number = number
        self.startDate = startDate
        self.endDate = endDate
        self.projected = projected
    }
}

public enum ScheduleDayStatus: String, Codable, Equatable, Sendable {
    case study
    case review
    case none
}

public struct ScheduleCalendarDay: Equatable, Sendable {
    public let dateNumber: Int
    public let dayOfMonth: Int
    public let dayOfWeek: Int
    public let status: ScheduleDayStatus
    public let perekID: Int?
    public let cycle: Int?
    public let projected: Bool
    public let reviewPerekIDs: [Int]?

    public init(
        dateNumber: Int,
        dayOfMonth: Int,
        dayOfWeek: Int,
        status: ScheduleDayStatus,
        perekID: Int?,
        cycle: Int?,
        projected: Bool,
        reviewPerekIDs: [Int]? = nil
    ) {
        self.dateNumber = dateNumber
        self.dayOfMonth = dayOfMonth
        self.dayOfWeek = dayOfWeek
        self.status = status
        self.perekID = perekID
        self.cycle = cycle
        self.projected = projected
        self.reviewPerekIDs = reviewPerekIDs
    }
}

private struct ConfirmedCycleSpan: Equatable, Sendable {
    let number: Int
    let startDate: Int
    let startDay: Int
    let endDay: Int
}

/// Immutable multi-cycle 929 schedule loaded from `tanah_perek_date`.
/// Confirmed cycles use exact stored assignments; unassigned in-cycle days
/// review the current week, and dates beyond the confirmed data project on
/// the established 1302-day cadence.
public struct PerekSchedule: Sendable {
    public static let cycleDays = 1_299
    public static let cycleSpanDays = 1_302
    public static let perakimPerCycle = 929
    public static let studyDaysPerWeek = 5

    private let entriesByDate: [Int: PerekScheduleEntry]
    private let entriesByCycle: [Int: [PerekScheduleEntry]]
    private let confirmedStarts: [(number: Int, startDate: Int)]
    private let confirmedSpans: [ConfirmedCycleSpan]
    private let cycleTimelines: [Int: (days: [Int], perekIDs: [Int])]

    public init(entries: [PerekScheduleEntry]) {
        var byDate = [Int: PerekScheduleEntry]()
        var byCycle = [Int: [PerekScheduleEntry]]()
        for entry in entries {
            byDate[entry.dateNumber] = entry
            byCycle[entry.cycle, default: []].append(entry)
        }
        for key in byCycle.keys {
            byCycle[key]?.sort { $0.perekID < $1.perekID }
        }

        confirmedStarts = byCycle.keys.sorted().map { cycle in
            let entries = byCycle[cycle] ?? []
            let start = entries.first { $0.perekID == 1 }?.dateNumber ?? entries.first?.dateNumber ?? 0
            return (cycle, start)
        }
        confirmedSpans = confirmedStarts.compactMap { start in
            guard let startDay = try? HebrewDateCalendar.dayIndex(for: start.startDate) else {
                return nil
            }
            return ConfirmedCycleSpan(
                number: start.number,
                startDate: start.startDate,
                startDay: startDay,
                endDay: startDay + Self.cycleDays - 1
            )
        }
        cycleTimelines = byCycle.mapValues { entries in
            let ordered = entries.sorted { $0.gregorianDayIndex < $1.gregorianDayIndex }
            return (ordered.map(\.gregorianDayIndex), ordered.map(\.perekID))
        }
        entriesByDate = byDate
        entriesByCycle = byCycle
    }

    public var confirmedCycleCount: Int {
        confirmedStarts.count
    }

    public var lastConfirmedCycleNumber: Int {
        confirmedStarts.last?.number ?? 0
    }

    public func cycle(number: Int) throws -> StudyCycle {
        guard number >= 1 else {
            throw PerekScheduleError.invalidCycleNumber
        }
        if let confirmed = confirmedStarts.first(where: { $0.number == number }) {
            return StudyCycle(
                number: number,
                startDate: confirmed.startDate,
                endDate: try HebrewDateCalendar.addingDays(Self.cycleDays - 1, to: confirmed.startDate),
                projected: false
            )
        }
        guard let first = confirmedStarts.first, let last = confirmedStarts.last else {
            throw PerekScheduleError.missingConfirmedCycleData
        }

        let anchor = number > last.number ? last : first
        let projectedStart = try HebrewDateCalendar.addingDays(
            (number - anchor.number) * Self.cycleSpanDays,
            to: anchor.startDate
        )
        return StudyCycle(
            number: number,
            startDate: projectedStart,
            endDate: try HebrewDateCalendar.addingDays(Self.cycleDays - 1, to: projectedStart),
            projected: true
        )
    }

    public func cycleForDate(_ dateNumber: Int) throws -> StudyCycle? {
        guard let first = confirmedSpans.first, let last = confirmedSpans.last else {
            return nil
        }
        let gregorianDay = try dayIndex(for: dateNumber)
        guard gregorianDay >= first.startDay else {
            return nil
        }
        for span in confirmedSpans where gregorianDay >= span.startDay && gregorianDay <= span.endDay {
            return try cycle(number: span.number)
        }
        guard gregorianDay > last.endDay else {
            return nil
        }
        return try projectedCycle(forDayIndex: gregorianDay, last: last)
    }

    public func cycleForDateOrUpcoming(_ dateNumber: Int) throws -> StudyCycle {
        if let cycle = try cycleForDate(dateNumber) {
            return cycle
        }
        guard !confirmedSpans.isEmpty else {
            return StudyCycle(number: 1, startDate: 0, endDate: 0, projected: true)
        }
        let gregorianDay = try dayIndex(for: dateNumber)
        for span in confirmedSpans where span.startDay > gregorianDay {
            return try cycle(number: span.number)
        }

        let last = confirmedSpans[confirmedSpans.count - 1]
        let spanLength = Self.cycleSpanDays
        let cyclesAhead = (gregorianDay - last.startDay) / spanLength + 1
        let startDay = last.startDay + cyclesAhead * spanLength
        return StudyCycle(
            number: last.number + cyclesAhead,
            startDate: HebrewDateCalendar.dateNumber(forDayIndex: startDay),
            endDate: HebrewDateCalendar.dateNumber(forDayIndex: startDay + Self.cycleDays - 1),
            projected: true
        )
    }

    public func resolveDay(_ dateNumber: Int) throws -> ScheduleCalendarDay {
        let parts = HebrewDateCalendar.parts(for: dateNumber)
        let dayOfWeek = try HebrewDateCalendar.dayOfWeek(for: dateNumber)
        if let exact = entriesByDate[dateNumber] {
            return ScheduleCalendarDay(
                dateNumber: dateNumber,
                dayOfMonth: parts.day,
                dayOfWeek: dayOfWeek,
                status: .study,
                perekID: exact.perekID,
                cycle: exact.cycle,
                projected: false
            )
        }
        guard let cycle = try cycleForDate(dateNumber) else {
            return ScheduleCalendarDay(
                dateNumber: dateNumber,
                dayOfMonth: parts.day,
                dayOfWeek: dayOfWeek,
                status: .none,
                perekID: nil,
                cycle: nil,
                projected: false
            )
        }
        if !cycle.projected {
            return try resolveConfirmedReviewDay(dateNumber, parts: parts, dayOfWeek: dayOfWeek, cycle: cycle)
        }
        return try resolveProjectedDay(dateNumber, parts: parts, dayOfWeek: dayOfWeek, cycle: cycle)
    }

    public func resolveDay(year: Int, legacyMonth: Int, day: Int) throws -> ScheduleCalendarDay {
        try resolveDay(year * 10_000 + legacyMonth * 100 + day)
    }

    public func todaysPerekID(dateNumber: Int) throws -> Int {
        try resolveDay(dateNumber).perekID ?? 1
    }

    private func resolveConfirmedReviewDay(
        _ dateNumber: Int,
        parts: HebrewDateParts,
        dayOfWeek: Int,
        cycle: StudyCycle
    ) throws -> ScheduleCalendarDay {
        guard let timeline = cycleTimelines[cycle.number] else {
            throw PerekScheduleError.missingConfirmedCycleData
        }
        let gregorianDay = try dayIndex(for: dateNumber)
        let weekStartDate = try HebrewDateCalendar.addingDays(-dayOfWeek, to: dateNumber)
        let weekStartIndex = try dayIndex(for: weekStartDate)
        var upper = lowerBound(timeline.days, value: gregorianDay)
        var firstInWeek = upper
        while firstInWeek > 0 && timeline.days[firstInWeek - 1] >= weekStartIndex {
            firstInWeek -= 1
        }

        let reviewedIDs: [Int]
        if firstInWeek < upper {
            reviewedIDs = Array(timeline.perekIDs[firstInWeek..<upper])
        } else {
            reviewedIDs = [timeline.perekIDs[max(0, upper - 1)]]
        }
        upper = max(1, upper)
        return ScheduleCalendarDay(
            dateNumber: dateNumber,
            dayOfMonth: parts.day,
            dayOfWeek: dayOfWeek,
            status: .review,
            perekID: timeline.perekIDs[upper - 1],
            cycle: cycle.number,
            projected: false,
            reviewPerekIDs: reviewedIDs
        )
    }

    private func resolveProjectedDay(
        _ dateNumber: Int,
        parts: HebrewDateParts,
        dayOfWeek: Int,
        cycle: StudyCycle
    ) throws -> ScheduleCalendarDay {
        guard let offset = try? HebrewDateCalendar.daysBetween(cycle.startDate, dateNumber) else {
            throw PerekScheduleError.invalidDate
        }
        let week = offset / 7
        let weekdayOffset = offset % 7
        let isStudyDay = weekdayOffset < Self.studyDaysPerWeek
        let weekBase = week * Self.studyDaysPerWeek
        let perekIndex =
            isStudyDay
            ? weekBase + weekdayOffset
            : weekBase + Self.studyDaysPerWeek - 1
        let reviewCount = min(Self.studyDaysPerWeek, Self.perakimPerCycle - weekBase)
        let reviewIDs = isStudyDay ? nil : (1...max(reviewCount, 1)).map { weekBase + $0 }
        return ScheduleCalendarDay(
            dateNumber: dateNumber,
            dayOfMonth: parts.day,
            dayOfWeek: dayOfWeek,
            status: isStudyDay ? .study : .review,
            perekID: perekIndex + 1,
            cycle: cycle.number,
            projected: true,
            reviewPerekIDs: reviewIDs
        )
    }

    private func projectedCycle(forDayIndex dayIndex: Int, last: ConfirmedCycleSpan) throws -> StudyCycle? {
        let cyclesAhead = (dayIndex - last.startDay) / Self.cycleSpanDays
        let startDay = last.startDay + cyclesAhead * Self.cycleSpanDays
        guard dayIndex < startDay + Self.cycleDays else {
            return nil
        }
        return StudyCycle(
            number: last.number + cyclesAhead,
            startDate: HebrewDateCalendar.dateNumber(forDayIndex: startDay),
            endDate: HebrewDateCalendar.dateNumber(forDayIndex: startDay + Self.cycleDays - 1),
            projected: true
        )
    }

    private func lowerBound(_ values: [Int], value: Int) -> Int {
        var lower = 0
        var upper = values.count
        while lower < upper {
            let middle = (lower + upper) / 2
            if values[middle] < value {
                lower = middle + 1
            } else {
                upper = middle
            }
        }
        return lower
    }

    private func dayIndex(for dateNumber: Int) throws -> Int {
        guard let index = try? HebrewDateCalendar.dayIndex(for: dateNumber) else {
            throw PerekScheduleError.invalidDate
        }
        return index
    }
}
