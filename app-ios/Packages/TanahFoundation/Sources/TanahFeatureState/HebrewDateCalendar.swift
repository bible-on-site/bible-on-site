import Foundation

public enum HebrewDateConversionError: Error, Equatable, Sendable {
    case invalidDate
}

/// Hebrew date in the legacy month numbering shared with the content
/// database: 1=Tishrei ... 5=Shevat, 6=Adar, 7=Nisan ... 12=Elul, and
/// 13/14=Adar I/II in leap years.
public struct HebrewDateParts: Codable, Equatable, Sendable {
    public let year: Int
    public let legacyMonth: Int
    public let day: Int

    public init(year: Int, legacyMonth: Int, day: Int) {
        self.year = year
        self.legacyMonth = legacyMonth
        self.day = day
    }

    public var number: Int {
        year * 10_000 + legacyMonth * 100 + day
    }
}

/// Calendar conversion boundary. Conversion functions use noon UTC so a
/// Hebrew civil date is never shifted by a local-time edge.
public enum HebrewDateCalendar {
    public static func isLeapYear(_ year: Int) -> Bool {
        (year * 7 + 1) % 19 < 7
    }

    public static func monthOrder(year: Int) -> [Int] {
        isLeapYear(year)
            ? [1, 2, 3, 4, 5, 13, 14, 7, 8, 9, 10, 11, 12]
            : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
    }

    public static func calendarMonth(year: Int, legacyMonth: Int) -> Int {
        guard isLeapYear(year) else {
            switch legacyMonth {
            case 1...5:
                return legacyMonth
            case 6...12:
                return legacyMonth + 1
            default:
                return legacyMonth
            }
        }
        switch legacyMonth {
        case 1...5:
            return legacyMonth
        case 6:
            return 7
        case 7...12:
            return legacyMonth + 1
        case 13:
            return 6
        case 14:
            return 7
        default:
            return legacyMonth
        }
    }

    public static func legacyMonth(year: Int, calendarMonth: Int) -> Int {
        guard isLeapYear(year) else {
            switch calendarMonth {
            case 1...5:
                return calendarMonth
            case 7...13:
                return calendarMonth - 1
            default:
                return calendarMonth
            }
        }
        switch calendarMonth {
        case 1...5:
            return calendarMonth
        case 6:
            return 13
        case 7:
            return 14
        default:
            return calendarMonth - 1
        }
    }

    public static func gregorianDate(for parts: HebrewDateParts) throws -> Date {
        let calendar = hebrewCalendar(timeZone: utcTimeZone)
        var components = DateComponents()
        components.year = parts.year
        components.month = calendarMonth(year: parts.year, legacyMonth: parts.legacyMonth)
        components.day = parts.day
        components.hour = 12
        guard let date = calendar.date(from: components) else {
            throw HebrewDateConversionError.invalidDate
        }

        let roundTrip = calendar.dateComponents([.year, .month, .day], from: date)
        guard roundTrip.year == parts.year,
            roundTrip.month == components.month,
            roundTrip.day == parts.day
        else {
            throw HebrewDateConversionError.invalidDate
        }
        return date
    }

    public static func gregorianDate(for dateNumber: Int) throws -> Date {
        try gregorianDate(for: parts(for: dateNumber))
    }

    public static func parts(for dateNumber: Int) -> HebrewDateParts {
        HebrewDateParts(
            year: dateNumber / 10_000,
            legacyMonth: (dateNumber / 100) % 100,
            day: dateNumber % 100
        )
    }

    public static func parts(from date: Date) -> HebrewDateParts {
        parts(from: date, timeZone: utcTimeZone)
    }

    public static func parts(from date: Date, timeZone: TimeZone) -> HebrewDateParts {
        let calendar = hebrewCalendar(timeZone: timeZone)
        let components = calendar.dateComponents([.year, .month, .day], from: date)
        let year = components.year ?? 0
        let calendarMonth = components.month ?? 0
        return HebrewDateParts(
            year: year,
            legacyMonth: legacyMonth(year: year, calendarMonth: calendarMonth),
            day: components.day ?? 0
        )
    }

    public static func dayIndex(for dateNumber: Int) throws -> Int {
        let date = try gregorianDate(for: dateNumber)
        return Int((date.timeIntervalSince1970 / 86_400).rounded(.down))
    }

    public static func dateNumber(forDayIndex dayIndex: Int) -> Int {
        let date = Date(timeIntervalSince1970: TimeInterval(dayIndex * 86_400))
        return parts(from: date).number
    }

    public static func addingDays(_ days: Int, to dateNumber: Int) throws -> Int {
        let dayIndex = try dayIndex(for: dateNumber)
        return Self.dateNumber(forDayIndex: dayIndex + days)
    }

    public static func daysBetween(_ first: Int, _ second: Int) throws -> Int {
        try dayIndex(for: second) - dayIndex(for: first)
    }

    public static func dayOfWeek(for dateNumber: Int) throws -> Int {
        let date = try gregorianDate(for: dateNumber)
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = utcTimeZone
        // Foundation weekdays are 1=Sunday ... 7=Saturday; the app contract
        // uses 0=Sunday ... 6=Saturday.
        return (calendar.component(.weekday, from: date) + 6) % 7
    }

    public static func hebrewMonthName(_ legacyMonth: Int, isLeapYear: Bool) -> String {
        guard isLeapYear else {
            return regularMonthNames[legacyMonth] ?? ""
        }
        if legacyMonth == 13 {
            return "אדר א"
        }
        if legacyMonth == 6 || legacyMonth == 14 {
            return "אדר ב"
        }
        return regularMonthNames[legacyMonth] ?? ""
    }

    public static func formattedDate(_ dateNumber: Int) -> String {
        let parts = parts(for: dateNumber)
        let month = hebrewMonthName(parts.legacyMonth, isLeapYear: isLeapYear(parts.year))
        guard !month.isEmpty else {
            return String(dateNumber)
        }
        return "\(HebrewNumerals.letters(for: parts.day)) \(month) \(HebrewNumerals.letters(for: parts.year % 1000))"
    }

    private static let utcTimeZone = TimeZone(secondsFromGMT: 0)!
    private static let regularMonthNames = [
        1: "תשרי",
        2: "חשוון",
        3: "כסלו",
        4: "טבת",
        5: "שבט",
        6: "אדר",
        7: "ניסן",
        8: "אייר",
        9: "סיון",
        10: "תמוז",
        11: "אב",
        12: "אלול"
    ]

    private static func hebrewCalendar(timeZone: TimeZone) -> Calendar {
        var calendar = Calendar(identifier: .hebrew)
        calendar.timeZone = timeZone
        return calendar
    }
}

/// Jerusalem learning-day clock. Tzeit is approximated by civil dusk at
/// zenith 96° for Jerusalem using the NOAA equation shared with the MAUI app.
public struct JerusalemHebrewClock: Sendable {
    private static let jerusalemLatitude = 31.778
    private static let jerusalemLongitude = 35.235

    private let now: @Sendable () -> Date
    private let timeZone: TimeZone

    public init(
        now: @escaping @Sendable () -> Date = { Date() },
        timeZone: TimeZone? = nil
    ) {
        self.now = now
        self.timeZone =
            timeZone
            ?? TimeZone(identifier: "Asia/Jerusalem")
            ?? TimeZone(secondsFromGMT: 2 * 3_600)!
    }

    public func todayDateNumber() -> Int {
        tzeitAwareHebrewParts(at: now()).number
    }

    public func todayHebrewMonthDay() -> (month: Int, day: Int) {
        let parts = tzeitAwareHebrewParts(at: now())
        return (parts.legacyMonth, parts.day)
    }

    public func learningDate() -> Date {
        let current = now()
        return secondsSinceMidnight(current) > tzeitSeconds(on: current)
            ? current.addingTimeInterval(86_400)
            : current
    }

    public func learningWeekdayName() -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        switch calendar.component(.weekday, from: learningDate()) {
        case 1: return "יום ראשון"
        case 2: return "יום שני"
        case 3: return "יום שלישי"
        case 4: return "יום רביעי"
        case 5: return "יום חמישי"
        case 6: return "יום שישי"
        case 7: return "שבת"
        default: return ""
        }
    }

    public func tzeitAwareHebrewParts(at instant: Date) -> HebrewDateParts {
        let base = HebrewDateCalendar.parts(from: instant, timeZone: timeZone)
        guard secondsSinceMidnight(instant) > tzeitSeconds(on: instant),
            let nextNumber = try? HebrewDateCalendar.addingDays(1, to: base.number)
        else {
            return base
        }
        return HebrewDateCalendar.parts(for: nextNumber)
    }

    public func nextTzeit(after instant: Date) -> Date {
        let sameDayTzeit = tzeitDate(on: instant)
        if instant <= sameDayTzeit {
            return sameDayTzeit
        }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let nextDayReference =
            calendar.date(byAdding: .day, value: 1, to: calendar.startOfDay(for: instant))
            ?? instant.addingTimeInterval(86_400)
        return tzeitDate(on: nextDayReference)
    }

    public func tzeitDate(on instant: Date) -> Date {
        var localCalendar = Calendar(identifier: .gregorian)
        localCalendar.timeZone = timeZone
        let fallback = { () -> Date in
            var components = localCalendar.dateComponents([.year, .month, .day], from: instant)
            components.hour = 19
            components.minute = 30
            components.second = 0
            return localCalendar.date(from: components) ?? instant
        }
        guard let dayOfYear = localCalendar.ordinality(of: .day, in: .year, for: instant) else {
            return fallback()
        }

        let gamma = 2 * Double.pi / 365 * (Double(dayOfYear - 1) + (18 - 12) / 24.0)
        let equationMinutes =
            229.18
            * (0.000075 + 0.001868 * cos(gamma)
                - 0.032077 * sin(gamma)
                - 0.014615 * cos(2 * gamma)
                - 0.040849 * sin(2 * gamma))
        let declination =
            0.006918 - 0.399912 * cos(gamma)
            + 0.070257 * sin(gamma)
            - 0.006758 * cos(2 * gamma)
            + 0.000907 * sin(2 * gamma)
            - 0.002697 * cos(3 * gamma)
            + 0.00148 * sin(3 * gamma)
        let latitude = Self.jerusalemLatitude * .pi / 180
        let zenith = 96.0 * .pi / 180
        let cosHourAngle =
            cos(zenith) / (cos(latitude) * cos(declination))
            - tan(latitude) * tan(declination)
        guard (-1...1).contains(cosHourAngle) else {
            return fallback()
        }

        let hourAngle = acos(cosHourAngle) * 180 / .pi
        let utcMinutes = 720 - 4 * (Self.jerusalemLongitude - hourAngle) - equationMinutes
        let localDay = localCalendar.dateComponents([.year, .month, .day], from: instant)
        var utcCalendar = Calendar(identifier: .gregorian)
        utcCalendar.timeZone = TimeZone(secondsFromGMT: 0)!
        var utcComponents = DateComponents()
        utcComponents.year = localDay.year
        utcComponents.month = localDay.month
        utcComponents.day = localDay.day
        guard let utcMidnight = utcCalendar.date(from: utcComponents) else {
            return fallback()
        }
        return utcMidnight.addingTimeInterval(utcMinutes * 60)
    }

    public func tzeitSeconds(on instant: Date) -> TimeInterval {
        secondsSinceMidnight(tzeitDate(on: instant))
    }

    private func secondsSinceMidnight(_ instant: Date) -> TimeInterval {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let components = calendar.dateComponents([.hour, .minute, .second], from: instant)
        let hours = components.hour ?? 0
        let minutes = components.minute ?? 0
        let seconds = components.second ?? 0
        return TimeInterval(hours * 3_600 + minutes * 60 + seconds)
    }
}
