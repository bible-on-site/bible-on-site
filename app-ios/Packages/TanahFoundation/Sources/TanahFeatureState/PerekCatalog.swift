import Foundation

public struct PerekPasuk: Equatable, Identifiable, Sendable {
    public let number: Int
    let display: PasukDisplayText

    public var text: String {
        display.canonical
    }

    public var id: Int {
        number
    }

    public init(number: Int, text: String) {
        self.init(number: number, display: PasukDisplayText(canonical: text))
    }

    init(number: Int, display: PasukDisplayText) {
        self.number = number
        self.display = display
    }

    public func displayText(preferences: ShellPreferenceSnapshot, perekID: Int? = nil) -> String {
        reading(preferences: preferences, perekID: perekID).text
    }

    public func reading(preferences: ShellPreferenceSnapshot, perekID: Int? = nil) -> NiqqudReading {
        display.formatted(preferences: preferences, verse: perekID.map { ($0, number) })
    }
}

public struct PerekCatalogEntry: Equatable, Sendable {
    public let perekID: Int
    public let seferID: Int
    public let seferName: String
    public let seferTanahUsName: String
    public let perekNumber: Int
    public let additional: Int?
    public let header: String
    public let date: String
    public let hebrewDate: String
    public let hebrewDateNumeric: Int
    public let tseit: String

    public init(
        perekID: Int,
        seferID: Int,
        seferName: String,
        seferTanahUsName: String,
        perekNumber: Int,
        additional: Int?,
        header: String,
        date: String,
        hebrewDate: String,
        hebrewDateNumeric: Int,
        tseit: String
    ) {
        self.perekID = perekID
        self.seferID = seferID
        self.seferName = seferName
        self.seferTanahUsName = seferTanahUsName
        self.perekNumber = perekNumber
        self.additional = additional
        self.header = header
        self.date = date
        self.hebrewDate = hebrewDate
        self.hebrewDateNumeric = hebrewDateNumeric
        self.tseit = tseit
    }

    /// Canonical plain-letter source, for example `בראשית א` or `שמואל ב ה`.
    public var source: String {
        let additionalPart = additional.map { HebrewNumerals.letters(for: $0) + " " } ?? ""
        return "\(seferName) \(additionalPart)\(HebrewNumerals.letters(for: perekNumber))"
    }
}

public struct HomePerekSelection: Equatable, Sendable {
    public let perek: PerekCatalogEntry?
    public let isLastLearnt: Bool

    public init(perek: PerekCatalogEntry?, isLastLearnt: Bool) {
        self.perek = perek
        self.isLastLearnt = isLastLearnt
    }
}

/// Immutable catalog read from the bundled Tanah view database.
public struct PerekCatalog: Equatable, Sendable {
    public let entries: [PerekCatalogEntry]
    public let schedule: PerekSchedule
    public let displayCycle: Int
    private let entriesByID: [Int: PerekCatalogEntry]

    public init(entries: [PerekCatalogEntry], schedule: PerekSchedule, displayCycle: Int) {
        self.entries = entries
        self.schedule = schedule
        self.displayCycle = displayCycle
        var byID = [Int: PerekCatalogEntry]()
        for entry in entries where byID[entry.perekID] == nil {
            byID[entry.perekID] = entry
        }
        entriesByID = byID
    }

    public static func == (lhs: PerekCatalog, rhs: PerekCatalog) -> Bool {
        lhs.entries == rhs.entries && lhs.displayCycle == rhs.displayCycle
    }

    public func perek(_ perekID: Int) -> PerekCatalogEntry? {
        entriesByID[perekID]
    }

    public func todaysPerekID(dateNumber: Int) -> Int {
        (try? schedule.todaysPerekID(dateNumber: dateNumber)) ?? 1
    }

    /// The home-card selection contract: a valid last-learnt choice wins only
    /// when that mode is selected; every missing or invalid value falls back
    /// to today's scheduled perek.
    public func homePerek(
        mode: PerekToLoadPreference,
        lastLearntPerek: Int?,
        todayDateNumber: Int
    ) -> HomePerekSelection {
        if mode == .lastLearnt,
            let lastLearntPerek,
            let last = perek(lastLearntPerek)
        {
            return HomePerekSelection(perek: last, isLastLearnt: true)
        }
        return HomePerekSelection(perek: perek(todaysPerekID(dateNumber: todayDateNumber)), isLastLearnt: false)
    }
}

/// Parses split-book additional letters. Hebrew numeric values are deliberate:
/// א/ב are 1/2 and עזרא's ע/נ additionals are 70/50 so normal gematria renders
/// their UI letters correctly.
public enum PerekAdditionalLetterParser {
    private static let valuesByLetter = [
        "א": 1,
        "ב": 2,
        "ג": 3,
        "ד": 4,
        "ה": 5,
        "ו": 6,
        "ז": 7,
        "ח": 8,
        "ט": 9,
        "י": 10,
        "נ": 50,
        "ע": 70
    ]

    public static func parse(_ letter: String?) -> Int? {
        guard let letter, !letter.isEmpty else {
            return nil
        }
        return valuesByLetter[letter]
    }
}
