import Foundation

public struct PerekIndexGroup: Equatable, Sendable {
    public let id: Int
    public let title: String
    public let seferRange: ClosedRange<Int>
}

public struct PerekIndexSefer: Equatable, Sendable {
    public let seferID: Int
    public let displayName: String
    public let firstPerekID: Int
}

public struct PerekIndexPerek: Equatable, Sendable {
    public let perekID: Int
    public let displayText: String
}

/// Cascading Torah/Neviim/Ketuvim → sefer → perek selection model. Unlike the
/// legacy implementation it derives counts and additionals from the validated
/// catalog itself, so the picker cannot drift from the bundled database.
public struct PerekIndexPickerModel: Equatable, Sendable {
    public static let groups = [
        PerekIndexGroup(id: 1, title: "תורה", seferRange: 1...5),
        PerekIndexGroup(id: 2, title: "נביאים", seferRange: 6...24),
        PerekIndexGroup(id: 3, title: "כתובים", seferRange: 25...35)
    ]

    public private(set) var selectedGroupID: Int
    public private(set) var selectedSeferID: Int?
    public private(set) var selectedPerekID: Int?
    private let entries: [PerekCatalogEntry]

    public init(entries: [PerekCatalogEntry], preselectedPerekID: Int? = nil) {
        self.entries = entries.sorted { $0.perekID < $1.perekID }
        if let preselectedPerekID,
            let preselected = self.entries.first(where: { $0.perekID == preselectedPerekID })
        {
            selectedGroupID = Self.groupID(forSefer: preselected.seferID)
            selectedSeferID = preselected.seferID
            selectedPerekID = preselected.perekID
        } else {
            selectedGroupID = 1
            selectedSeferID = nil
            selectedPerekID = nil
            selectGroup(1)
        }
    }

    public var sefarim: [PerekIndexSefer] {
        Self.sefarim(entries: entries, groupID: selectedGroupID)
    }

    public var perakim: [PerekIndexPerek] {
        guard let selectedSeferID else {
            return []
        }
        return Self.perakim(entries: entries, seferID: selectedSeferID)
    }

    public mutating func selectGroup(_ groupID: Int) {
        selectedGroupID = groupID
        selectedSeferID = sefarim.first?.seferID
        selectedPerekID = perakim.first?.perekID
    }

    public mutating func selectSefer(_ seferID: Int) {
        selectedSeferID = seferID
        selectedPerekID = perakim.first?.perekID
    }

    public mutating func selectPerek(_ perekID: Int) {
        guard perakim.contains(where: { $0.perekID == perekID }) else {
            return
        }
        selectedPerekID = perekID
    }

    public static func groupID(forSefer seferID: Int) -> Int {
        groups.first { $0.seferRange.contains(seferID) }?.id ?? 1
    }

    public static func sefarim(entries: [PerekCatalogEntry], groupID: Int) -> [PerekIndexSefer] {
        guard let group = groups.first(where: { $0.id == groupID }) else {
            return []
        }
        var result: [PerekIndexSefer] = []
        var seen = Set<Int>()
        for entry in entries.sorted(by: { $0.perekID < $1.perekID })
        where group.seferRange.contains(entry.seferID) && !seen.contains(entry.seferID) {
            seen.insert(entry.seferID)
            result.append(
                PerekIndexSefer(
                    seferID: entry.seferID,
                    displayName: baseSeferName(entry),
                    firstPerekID: entry.perekID
                )
            )
        }
        return result
    }

    public static func perakim(entries: [PerekCatalogEntry], seferID: Int) -> [PerekIndexPerek] {
        entries
            .filter { $0.seferID == seferID }
            .sorted { $0.perekID < $1.perekID }
            .map { entry in
                let number = HebrewNumerals.letters(for: entry.perekNumber)
                let prefix = entry.additional.map { HebrewNumerals.letters(for: $0) + " " } ?? ""
                return PerekIndexPerek(perekID: entry.perekID, displayText: prefix + number)
            }
    }

    private static func baseSeferName(_ entry: PerekCatalogEntry) -> String {
        guard entry.additional != nil, entry.seferName.count > 2 else {
            return entry.seferName
        }
        var name = entry.seferName
        guard let last = name.last, ["א", "ב", "ע", "נ"].contains(last),
            name.dropLast().last == " "
        else {
            return entry.seferName
        }
        name.removeLast(2)
        return name
    }
}
