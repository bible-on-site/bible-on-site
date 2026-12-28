import Foundation

public enum ReadingDivisionID: String, Codable, Equatable, Sendable {
    case masora
    case parasha
}

public enum ReadingClosingBreak: String, Codable, Equatable, Sendable {
    case ptuha
    case stuma

    public var displayLabel: String {
        switch self {
        case .ptuha:
            return "פרשה פתוחה"
        case .stuma:
            return "פרשה סתומה"
        }
    }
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

    /// Pasuk-level containment for resolving sparse division units. The
    /// canonical pasuk address is segment zero, so a unit that begins
    /// mid-pasuk does not own that pasuk's canonical entry point.
    public func containsPasukAddress(perekID: Int, pasuk: Int) -> Bool {
        guard isValidCanonicalRange else {
            return false
        }
        let coordinate = ScriptureCoordinate(perekID: perekID, pasuk: pasuk, segmentIndex: 0)
        guard coordinate.perekID >= start.perekID, coordinate.perekID <= end.perekID else {
            return false
        }
        if coordinate.perekID == start.perekID {
            if coordinate.pasuk < start.pasuk {
                return false
            }
            if coordinate.pasuk == start.pasuk,
                (start.segmentIndex ?? 0) > (coordinate.segmentIndex ?? 0)
            {
                return false
            }
        }
        if coordinate.perekID == end.perekID {
            if coordinate.pasuk > end.pasuk {
                return false
            }
            if coordinate.pasuk == end.pasuk,
                let endSegmentIndex = end.segmentIndex,
                endSegmentIndex < (coordinate.segmentIndex ?? 0)
            {
                return false
            }
        }
        return true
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
    public let aliyahLayers: [AliyahLayer]

    public init(
        unitID: Int,
        slug: String,
        seferID: Int,
        seferName: String,
        order: Int,
        heading: String,
        closingBreak: ReadingClosingBreak?,
        ranges: [ScriptureRange],
        auxiliaryReadings: [AuxiliaryReading],
        aliyahLayers: [AliyahLayer] = []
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
        self.aliyahLayers = aliyahLayers
    }
}

public struct AliyahBoundary: Codable, Equatable, Sendable {
    public let ordinal: Int
    public let role: String
    public let label: String
    public let start: ScriptureCoordinate

    public init(ordinal: Int, role: String, label: String, start: ScriptureCoordinate) {
        self.ordinal = ordinal
        self.role = role
        self.label = label
        self.start = start
    }
}

public struct AliyahLayer: Codable, Equatable, Sendable {
    struct Key: Hashable {
        let readingID: String
        let schemeID: String
    }

    public let readingID: String
    public let schemeID: String
    public let schemeLabel: String
    public let joinedReadingLabel: String?
    public let applicability: String?
    public let customID: String?
    public let boundaries: [AliyahBoundary]

    var key: Key { Key(readingID: readingID, schemeID: schemeID) }

    public init(
        readingID: String, schemeID: String, schemeLabel: String, joinedReadingLabel: String? = nil,
        applicability: String? = nil, customID: String? = nil, boundaries: [AliyahBoundary]
    ) {
        self.readingID = readingID
        self.schemeID = schemeID
        self.schemeLabel = schemeLabel
        self.joinedReadingLabel = joinedReadingLabel
        self.applicability = applicability
        self.customID = customID
        self.boundaries = boundaries
    }
}

private struct ReadingRangeBucketEntry: Equatable, Sendable {
    let unitID: Int
    let range: ScriptureRange
}

public struct ReadingDivisionCatalog: Equatable, Sendable {
    public let divisionID: ReadingDivisionID
    public let units: [ReadingUnit]
    private let unitsByID: [Int: ReadingUnit]
    private let rangeBucketsByPerekID: [Int: [ReadingRangeBucketEntry]]

    public init(divisionID: ReadingDivisionID, units: [ReadingUnit]) {
        self.divisionID = divisionID
        var seenIDs = Set<Int>()
        let uniqueUnits = units.filter { seenIDs.insert($0.unitID).inserted }
        self.units = uniqueUnits.sorted { $0.unitID < $1.unitID }
        var lookup: [Int: ReadingUnit] = [:]
        var buckets: [Int: [ReadingRangeBucketEntry]] = [:]
        for unit in self.units {
            lookup[unit.unitID] = unit
            for range in unit.ranges where range.isValidCanonicalRange {
                for perekID in range.start.perekID...range.end.perekID {
                    buckets[perekID, default: []].append(ReadingRangeBucketEntry(unitID: unit.unitID, range: range))
                }
            }
        }
        unitsByID = lookup
        rangeBucketsByPerekID = buckets
    }

    public func unit(_ unitID: Int) -> ReadingUnit? {
        unitsByID[unitID]
    }

    /// Resolves a canonical pasuk address through sparse per-perek buckets.
    /// Ordered division traversal preserves the earlier unit when two adjacent
    /// units share one boundary pasuk at different segment offsets.
    public func unitContainingPasuk(perekID: Int, pasuk: Int) -> ReadingUnit? {
        for entry in rangeBucketsByPerekID[perekID] ?? [] {
            if entry.range.containsPasukAddress(perekID: perekID, pasuk: pasuk),
                let unit = unit(entry.unitID)
            {
                return unit
            }
        }
        return nil
    }
}
