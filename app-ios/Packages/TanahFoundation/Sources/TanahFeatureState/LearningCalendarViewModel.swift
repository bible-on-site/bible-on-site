import Foundation

public enum LearningCalendarMode: String, CaseIterable {
    case month = "חודשי"
    case year = "שנתי"
    case cycle = "מחזור מלא"
}

public struct LearningCalendarMonth: Hashable {
    public let year: Int
    public let month: Int

    public init(dateNumber: Int) {
        let parts = HebrewDateCalendar.parts(for: dateNumber)
        year = parts.year
        month = parts.legacyMonth
    }

    public var title: String {
        HebrewDateCalendar.hebrewMonthName(month, isLeapYear: HebrewDateCalendar.isLeapYear(year))
    }

    public var fullTitle: String { "\(title) \(Self.yearTitle(year))" }

    public static func yearTitle(_ year: Int) -> String {
        "ה'\(HebrewNumerals.letters(for: year % 1000))"
    }

    fileprivate var firstDate: Int { year * 10_000 + month * 100 + 1 }

    fileprivate init(year: Int, month: Int) {
        self.year = year
        self.month = month
    }
}

public struct LearningCalendarDay {
    public let schedule: ScheduleCalendarDay
    public let gregorianDate: Date
    public let source: String?
    public let reviewSources: [String]
    public let isToday: Bool

    public var reviewSummary: String? {
        reviewSources.isEmpty ? source : reviewSources.joined(separator: ", ")
    }

    public var readerTarget: ReaderTarget? {
        schedule.perekID.map { .calendar(perekID: $0, studyDateNumber: schedule.dateNumber) }
    }

    public func sharesWeekendReview(with next: Self) -> Bool {
        schedule.dayOfWeek == 5 && next.schedule.dayOfWeek == 6
            && schedule.status == .review && next.schedule.status == .review
            && schedule.cycle == next.schedule.cycle && schedule.reviewPerekIDs == next.schedule.reviewPerekIDs
    }
}

public struct LearningCalendarViewModel {
    private struct Limits {
        let months: [LearningCalendarMonth]
        let cycles: [StudyCycle]
        let current: Int
    }

    public private(set) var mode: LearningCalendarMode = .month
    public private(set) var monthIndex: Int
    public private(set) var cycleNumber: Int
    public private(set) var today: Int
    public private(set) var months: [LearningCalendarMonth]
    public private(set) var cycles: [StudyCycle]
    private let catalog: PerekCatalog

    public init(catalog: PerekCatalog, today: Int) throws {
        self.catalog = catalog
        self.today = today
        let limits = try Self.limits(schedule: catalog.schedule, today: today)
        months = limits.months
        cycles = limits.cycles
        monthIndex = months.firstIndex(of: LearningCalendarMonth(dateNumber: today)) ?? 0
        cycleNumber = limits.current
    }

    public var month: LearningCalendarMonth { months[monthIndex] }
    public var cycle: StudyCycle { cycles[cycleNumber - 1] }
    public var years: [Int] { Array(Set(months.map(\.year))).sorted() }
    public var yearMonths: [LearningCalendarMonth] { months.filter { $0.year == month.year } }

    public var cycleMonths: [LearningCalendarMonth] {
        guard let first = months.firstIndex(of: LearningCalendarMonth(dateNumber: cycle.startDate)),
            let last = months.firstIndex(of: LearningCalendarMonth(dateNumber: cycle.endDate))
        else { return [] }
        return Array(months[first...last])
    }

    public func weeks(for month: LearningCalendarMonth, inCycle cycleNumber: Int? = nil) -> [[LearningCalendarDay?]] {
        guard let weekday = try? HebrewDateCalendar.dayOfWeek(for: month.firstDate) else { return [] }
        var days = [LearningCalendarDay?](repeating: nil, count: weekday)
        for day in 0..<30 {
            let dateNumber = month.firstDate + day
            guard let gregorian = try? HebrewDateCalendar.gregorianDate(for: dateNumber),
                let resolved = try? catalog.schedule.resolveDay(dateNumber)
            else { break }
            let schedule =
                resolved.cycle.map { $0 <= cycles.count && (cycleNumber == nil || $0 == cycleNumber) } ?? true
                ? resolved
                : ScheduleCalendarDay(
                    dateNumber: dateNumber, dayOfMonth: resolved.dayOfMonth, dayOfWeek: resolved.dayOfWeek,
                    status: .none, perekID: nil, cycle: nil, projected: false
                )
            days.append(
                LearningCalendarDay(
                    schedule: schedule, gregorianDate: gregorian,
                    source: schedule.perekID.flatMap { catalog.perek($0)?.source },
                    reviewSources: (schedule.reviewPerekIDs ?? []).compactMap { catalog.perek($0)?.source },
                    isToday: dateNumber == today
                )
            )
        }
        days += Array(repeating: nil, count: (7 - days.count % 7) % 7)
        return stride(from: 0, to: days.count, by: 7).map { Array(days[$0..<($0 + 7)]) }
    }

    public mutating func setMode(_ mode: LearningCalendarMode) {
        self.mode = mode
        syncCycleWithVisibleMonth()
    }

    public mutating func selectMonth(_ month: LearningCalendarMonth, showMonth: Bool = false) {
        guard let index = months.firstIndex(of: month) else { return }
        monthIndex = index
        if showMonth { mode = .month }
        syncCycleWithVisibleMonth()
    }

    private mutating func syncCycleWithVisibleMonth() {
        if mode != .cycle, !cycleMonths.contains(month),
            let containingCycle = try? catalog.schedule.cycleForDateOrUpcoming(month.firstDate)
        {
            cycleNumber = min(containingCycle.number, cycles.count)
        }
    }

    public mutating func selectYear(_ year: Int) {
        let options = months.filter { $0.year == year }
        let matchingMonth = options.first { $0.month == month.month }
        let adar =
            [6, 13, 14].contains(month.month)
            ? options.first { $0.month == (HebrewDateCalendar.isLeapYear(year) ? 14 : 6) }
            : nil
        if let selected = matchingMonth ?? adar ?? options.last { selectMonth(selected) }
    }

    public mutating func selectCycle(_ number: Int) {
        guard cycles.indices.contains(number - 1) else { return }
        if mode != .cycle { selectMonth(LearningCalendarMonth(dateNumber: cycles[number - 1].startDate)) }
        cycleNumber = number
    }

    public func canMove(_ direction: Int) -> Bool {
        switch mode {
        case .month: return months.indices.contains(monthIndex + direction)
        case .year: return years.contains(month.year + direction)
        case .cycle: return cycles.indices.contains(cycleNumber + direction - 1)
        }
    }

    public mutating func move(_ direction: Int) {
        guard canMove(direction) else { return }
        switch mode {
        case .month: selectMonth(months[monthIndex + direction])
        case .year: selectYear(month.year + direction)
        case .cycle: selectCycle(cycleNumber + direction)
        }
    }

    public mutating func goToToday(_ today: Int) throws {
        let limits = try Self.limits(schedule: catalog.schedule, today: today)
        self.today = today
        months = limits.months
        cycles = limits.cycles
        monthIndex = months.firstIndex(of: LearningCalendarMonth(dateNumber: today)) ?? 0
        cycleNumber = limits.current
    }

    public mutating func refreshToday(_ today: Int) throws {
        guard today != self.today else { return }
        let previousMonth = month
        let previousCycle = cycleNumber
        try goToToday(today)
        selectMonth(previousMonth)
        if mode == .cycle { selectCycle(previousCycle) }
    }

    private static func limits(
        schedule: PerekSchedule, today: Int
    ) throws -> Limits {
        let first = try schedule.cycle(number: 1)
        let current = try schedule.cycleForDate(today)
        let next =
            try current.map { try schedule.cycle(number: $0.number + 1) }
            ?? schedule.cycleForDateOrUpcoming(today)
        let firstYear = HebrewDateCalendar.parts(for: first.startDate).year
        let last = LearningCalendarMonth(dateNumber: next.endDate)
        guard firstYear <= last.year, next.number > 0 else { throw PerekScheduleError.invalidDate }
        let months = (firstYear...last.year).flatMap { year in
            HebrewDateCalendar.monthOrder(year: year).map { LearningCalendarMonth(year: year, month: $0) }
        }
        let end = months.firstIndex(of: last) ?? months.count - 1
        let cycles = try (1...next.number).map { try schedule.cycle(number: $0) }
        return Limits(months: Array(months[...end]), cycles: cycles, current: current?.number ?? next.number)
    }
}
