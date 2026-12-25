import Foundation

public enum ReadingDivisionID: String, Codable, Equatable, Sendable {
    case masora
    case parasha
}

public enum ReadingClosingBreak: String, Codable, Equatable, Sendable {
    case ptuha
    case stuma
}

/// Canonical scripture coordinate used by bundled reading-division ranges.
/// Segment indexes are preserved because מסורה units can cut inside a pasuk;
/// the first parasha slice renders whole boundary pesukim.
public struct ScriptureCoordinate: Codable, Equatable, Sendable {
    public let perekID: Int
    public let pasuk: Int
    public let segmentIndex: Int?

    public init(perekID: Int, pasuk: Int, segmentIndex: Int? = nil) {
        self.perekID = perekID
        self.pasuk = pasuk
        self.segmentIndex = segmentIndex
    }
}

public struct ScriptureRange: Codable, Equatable, Sendable {
    public let start: ScriptureCoordinate
    public let end: ScriptureCoordinate

    public init(start: ScriptureCoordinate, end: ScriptureCoordinate) {
        self.start = start
        self.end = end
    }

    /// Validates corpus bounds, positive pesukim, non-negative segment indexes
    /// and canonical ordering before range content is trusted by a reader. In
    /// one pasuk, a missing end segment means the pasuk's final segment.
    public var isValidCanonicalRange: Bool {
        guard Self.isValidCoordinate(start), Self.isValidCoordinate(end) else {
            return false
        }
        if start.perekID != end.perekID {
            return start.perekID < end.perekID
        }
        if start.pasuk != end.pasuk {
            return start.pasuk < end.pasuk
        }
        guard let endSegmentIndex = end.segmentIndex else {
            return true
        }
        return (start.segmentIndex ?? 0) <= endSegmentIndex
    }

    private static func isValidCoordinate(_ coordinate: ScriptureCoordinate) -> Bool {
        (1...929).contains(coordinate.perekID)
            && coordinate.pasuk > 0
            && (coordinate.segmentIndex ?? 0) >= 0
    }
}

/// Ordered auxiliary reading attached to a unit. For parasha units this is
/// one Haftara custom; the ordinal is retained to preserve source ordering.
public struct AuxiliaryReading: Codable, Equatable, Sendable {
    public let ordinal: Int
    public let id: String
    public let label: String
    public let ranges: [ScriptureRange]

    public init(ordinal: Int, id: String, label: String, ranges: [ScriptureRange]) {
        self.ordinal = ordinal
        self.id = id
        self.label = label
        self.ranges = ranges
    }
}

/// One ordered unit in a bundled alternative reading division. Unit IDs are
/// scoped to their division: parasha and masora both start at one.
public struct ReadingUnit: Codable, Equatable, Sendable {
    public let unitID: Int
    public let slug: String
    public let seferID: Int
    public let seferName: String
    public let order: Int
    public let heading: String
    public let closingBreak: ReadingClosingBreak?
    public let ranges: [ScriptureRange]
    public let auxiliaryReadings: [AuxiliaryReading]

    public init(
        unitID: Int,
        slug: String,
        seferID: Int,
        seferName: String,
        order: Int,
        heading: String,
        closingBreak: ReadingClosingBreak?,
        ranges: [ScriptureRange],
        auxiliaryReadings: [AuxiliaryReading]
    ) {
        self.unitID = unitID
        self.slug = slug
        self.seferID = seferID
        self.seferName = seferName
        self.order = order
        self.heading = heading
        self.closingBreak = closingBreak
        self.ranges = ranges
        self.auxiliaryReadings = auxiliaryReadings
    }
}

public struct ReadingDivisionCatalog: Equatable, Sendable {
    public let divisionID: ReadingDivisionID
    public let units: [ReadingUnit]
    private let unitsByID: [Int: ReadingUnit]

    public init(divisionID: ReadingDivisionID, units: [ReadingUnit]) {
        self.divisionID = divisionID
        var seenIDs = Set<Int>()
        let uniqueUnits = units.filter { seenIDs.insert($0.unitID).inserted }
        self.units = uniqueUnits.sorted { $0.unitID < $1.unitID }
        var lookup: [Int: ReadingUnit] = [:]
        for unit in self.units {
            lookup[unit.unitID] = unit
        }
        unitsByID = lookup
    }

    public func unit(_ unitID: Int) -> ReadingUnit? {
        unitsByID[unitID]
    }
}
