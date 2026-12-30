import Foundation

public struct ReadingPerekSlice: Equatable, Sendable {
    public let perekID: Int
    public let startPasuk: Int
    public let endPasuk: Int
    public let startSegmentIndex: Int?
    public let endSegmentIndex: Int?

    public init(
        perekID: Int,
        startPasuk: Int,
        endPasuk: Int,
        startSegmentIndex: Int? = nil,
        endSegmentIndex: Int? = nil
    ) {
        self.perekID = perekID
        self.startPasuk = startPasuk
        self.endPasuk = endPasuk
        self.startSegmentIndex = startSegmentIndex
        self.endSegmentIndex = endSegmentIndex
    }
}

/// Pure range decomposition shared by division readers. Interior perakim use
/// `Int.max` as an open upper bound so the renderer clips to the actual perek
/// length instead of duplicating canonical pasuk-count data.
public enum ReadingRangeSlicing {
    public static func perekSlices(for range: ScriptureRange) -> [ReadingPerekSlice] {
        guard range.isValidCanonicalRange else {
            return []
        }
        return (range.start.perekID...range.end.perekID).map { perekID in
            ReadingPerekSlice(
                perekID: perekID,
                startPasuk: perekID == range.start.perekID ? range.start.pasuk : 1,
                endPasuk: perekID == range.end.perekID ? range.end.pasuk : Int.max,
                startSegmentIndex: perekID == range.start.perekID ? range.start.segmentIndex : nil,
                endSegmentIndex: perekID == range.end.perekID ? range.end.segmentIndex : nil
            )
        }
    }

    public static func distinctPerekIDs(for ranges: [ScriptureRange]) -> [Int] {
        var seen = Set<Int>()
        var result: [Int] = []
        for range in ranges {
            for slice in perekSlices(for: range) where !seen.contains(slice.perekID) {
                seen.insert(slice.perekID)
                result.append(slice.perekID)
            }
        }
        return result
    }
}

/// Resolves canonical perek display data for range labels. Same-sefer crossing
/// labels omit the repeated sefer name, while additionals such as שמואל א/ב
/// are deliberately treated as different reading contexts.
public struct ReadingReferenceResolver {
    private let sourceForPerek: (Int) -> String?
    private let perekNumberForPerek: (Int) -> Int?
    private let sameReadingContext: (Int, Int) -> Bool

    public init(catalog: PerekCatalog?) {
        sourceForPerek = { perekID in
            catalog?.perek(perekID)?.source
        }
        perekNumberForPerek = { perekID in
            catalog?.perek(perekID)?.perekNumber
        }
        sameReadingContext = { firstID, secondID in
            guard let first = catalog?.perek(firstID),
                let second = catalog?.perek(secondID)
            else {
                return false
            }
            return first.seferID == second.seferID && first.additional == second.additional
        }
    }

    public init(
        sourceForPerek: @escaping (Int) -> String?,
        perekNumberForPerek: @escaping (Int) -> Int?,
        sameReadingContext: @escaping (Int, Int) -> Bool
    ) {
        self.sourceForPerek = sourceForPerek
        self.perekNumberForPerek = perekNumberForPerek
        self.sameReadingContext = sameReadingContext
    }

    public func source(perekID: Int) -> String? {
        sourceForPerek(perekID)
    }

    public func label(for range: ScriptureRange) -> String {
        guard let startSource = sourceForPerek(range.start.perekID),
            let endSource = sourceForPerek(range.end.perekID)
        else {
            return ""
        }
        let startPasuk = HebrewNumerals.letters(for: range.start.pasuk)
        let endPasuk = HebrewNumerals.letters(for: range.end.pasuk)
        if range.start.perekID == range.end.perekID {
            if range.start.pasuk == range.end.pasuk {
                return "\(startSource) \(startPasuk)"
            }
            return "\(startSource) \(startPasuk)-\(endPasuk)"
        }

        let endReference: String
        if sameReadingContext(range.start.perekID, range.end.perekID),
            let endPerekNumber = perekNumberForPerek(range.end.perekID)
        {
            endReference = HebrewNumerals.letters(for: endPerekNumber)
        } else {
            endReference = endSource
        }
        return "\(startSource) \(startPasuk) - \(endReference) \(endPasuk)"
    }

    public func reference(for ranges: [ScriptureRange]) -> String {
        ranges.map { label(for: $0) }.filter { !$0.isEmpty }.joined(separator: " + ")
    }
}

public struct ReadingUnitListSection: Equatable, Sendable {
    public let seferID: Int
    public let seferName: String
    public let units: [ReadingUnit]

    public init(seferID: Int, seferName: String, units: [ReadingUnit]) {
        self.seferID = seferID
        self.seferName = seferName
        self.units = units
    }
}

public enum ReadingUnitGrouping {
    public static func sections(for units: [ReadingUnit]) -> [ReadingUnitListSection] {
        var seferOrder: [Int] = []
        var namesBySeferID: [Int: String] = [:]
        var unitsBySeferID: [Int: [ReadingUnit]] = [:]
        for unit in units {
            if unitsBySeferID[unit.seferID] == nil {
                seferOrder.append(unit.seferID)
                namesBySeferID[unit.seferID] = unit.seferName
            }
            unitsBySeferID[unit.seferID, default: []].append(unit)
        }
        return seferOrder.map { seferID in
            ReadingUnitListSection(
                seferID: seferID,
                seferName: namesBySeferID[seferID] ?? "",
                units: unitsBySeferID[seferID] ?? []
            )
        }
    }
}

/// Haftarah visibility for a saved custom. Conjunctive variants apply to
/// every custom named by their id; when no variant matches, every published
/// variant remains visible instead of dropping the reading.
public enum ReadingHaftaraSelection {
    public static let allCustoms = "all"

    public static func normalizedCustom(_ value: String?) -> String {
        guard let value, ["all", "sefaradi", "ashkenazi", "temani"].contains(value) else {
            return allCustoms
        }
        return value
    }

    public static func visibleReadings(
        _ readings: [AuxiliaryReading],
        custom: String?
    ) -> [AuxiliaryReading] {
        let normalized = normalizedCustom(custom)
        guard normalized != allCustoms else {
            return readings
        }
        let matches = readings.filter { reading in
            customs(of: reading.id).contains(normalized)
        }
        return matches.isEmpty ? readings : matches
    }

    private static func customs(of id: String) -> [String] {
        guard id.hasPrefix("haftara-") else {
            return []
        }
        return id.dropFirst("haftara-".count)
            .split(separator: "-")
            .map(String.init)
    }
}

/// Division-reader article selection: the union of the articles of every
/// covered perek, deduplicated by article ID. Daily date overrides are a
/// calendar-reader concern and intentionally do not replace division results.
public enum ReadingUnitArticleSelection {
    public static func articles(
        snapshot: GetStarterOperation.StarterSnapshot?,
        unit: ReadingUnit,
        haftaraCustom: String? = nil
    ) -> [GetStarterOperation.StarterArticle] {
        guard let snapshot else {
            return []
        }
        let visibleAuxiliaryReadings = ReadingHaftaraSelection.visibleReadings(
            unit.auxiliaryReadings,
            custom: haftaraCustom
        )
        let coveredRanges = unit.ranges + visibleAuxiliaryReadings.flatMap(\.ranges)
        var seen = Set<Int>()
        var selected: [GetStarterOperation.StarterArticle] = []
        for perekID in ReadingRangeSlicing.distinctPerekIDs(for: coveredRanges) {
            let perekArticles = snapshot.articles
                .filter { $0.perekId == perekID }
                .sorted { first, second in
                    first.priority == second.priority ? first.id < second.id : first.priority < second.priority
                }
            for article in perekArticles where !seen.contains(article.id) {
                seen.insert(article.id)
                selected.append(article)
            }
        }
        return selected
    }
}

public struct ReadingUnitPasukRow: Equatable, Identifiable, Sendable {
    public let key: String
    public let anchor: Int
    public let perekID: Int
    public let number: Int
    public let aliyahMarkers: [String]
    let pasuk: PerekPasuk

    public var text: String {
        pasuk.text
    }

    public func displayText(preferences: ShellPreferenceSnapshot) -> String {
        reading(preferences: preferences).text
    }

    public func reading(preferences: ShellPreferenceSnapshot) -> NiqqudReading {
        pasuk.reading(preferences: preferences, perekID: perekID)
    }

    public var id: String {
        key
    }
}

public struct ReadingUnitPerekBlock: Equatable, Identifiable, Sendable {
    public let key: String
    public let perekID: Int
    public let source: String
    public let rows: [ReadingUnitPasukRow]

    public var id: String {
        key
    }
}

public struct ReadingUnitTextSection: Equatable, Identifiable, Sendable {
    public let key: String
    public let title: String
    public let reference: String
    public let blocks: [ReadingUnitPerekBlock]
    public let showsPerekLabels: Bool

    public var id: String {
        key
    }
}

struct ReadingUnitSectionSpec {
    let key: String
    let title: String
    let ranges: [ScriptureRange]
}

/// Builds deterministic display rows for a division unit. Parasha ranges end
/// at pasuk boundaries, so boundary pesukim render whole. Segment indexes stay
/// in the source model for the segment-accurate masora reader.
public enum ReadingUnitTextFactory {
    public static func requiredPerekIDs(for unit: ReadingUnit, haftaraCustom: String? = nil) -> [Int] {
        let auxiliaryReadings = ReadingHaftaraSelection.visibleReadings(
            unit.auxiliaryReadings,
            custom: haftaraCustom
        )
        return ReadingRangeSlicing.distinctPerekIDs(
            for: unit.ranges + auxiliaryReadings.flatMap(\.ranges)
        )
    }

    public static func sections(
        for unit: ReadingUnit,
        pesukimByPerek: [Int: [PerekPasuk]],
        referenceResolver: ReadingReferenceResolver,
        haftaraCustom: String? = nil,
        aliyahCustom: String? = nil
    ) -> [ReadingUnitTextSection] {
        var sections = [
            makeSection(
                spec: ReadingUnitSectionSpec(key: "torah", title: "קריאת התורה", ranges: unit.ranges),
                pesukimByPerek: pesukimByPerek,
                referenceResolver: referenceResolver,
                startingAnchor: 1,
                markers: AliyahMarkers.byAddress(layers: unit.aliyahLayers, custom: aliyahCustom)
            )
        ]
        var nextAnchor = sections[0].blocks.flatMap(\.rows).count + 1
        let auxiliaryReadings = ReadingHaftaraSelection.visibleReadings(
            unit.auxiliaryReadings,
            custom: haftaraCustom
        )
        for auxiliary in auxiliaryReadings {
            let section = makeSection(
                spec: ReadingUnitSectionSpec(
                    key: "haftara-\(auxiliary.ordinal)-\(auxiliary.id)",
                    title: "הפטרה - \(auxiliary.label)",
                    ranges: auxiliary.ranges
                ),
                pesukimByPerek: pesukimByPerek,
                referenceResolver: referenceResolver,
                startingAnchor: nextAnchor
            )
            nextAnchor += section.blocks.flatMap(\.rows).count
            sections.append(section)
        }
        return sections
    }

    static func makeSection(
        spec: ReadingUnitSectionSpec,
        pesukimByPerek: [Int: [PerekPasuk]],
        referenceResolver: ReadingReferenceResolver,
        startingAnchor: Int,
        markers: [AliyahMarkerAddress: [String]] = [:]
    ) -> ReadingUnitTextSection {
        var blocks: [ReadingUnitPerekBlock] = []
        var sliceOrdinal = 0
        var nextAnchor = startingAnchor
        for range in spec.ranges {
            for slice in ReadingRangeSlicing.perekSlices(for: range) {
                var rows: [ReadingUnitPasukRow] = []
                for pasuk in pesukimByPerek[slice.perekID] ?? []
                where pasuk.number >= slice.startPasuk && pasuk.number <= slice.endPasuk {
                    let address = AliyahMarkerAddress(perekID: slice.perekID, pasuk: pasuk.number)
                    rows.append(
                        ReadingUnitPasukRow(
                            key: "\(spec.key)-\(sliceOrdinal)-\(pasuk.number)",
                            anchor: nextAnchor,
                            perekID: slice.perekID,
                            number: pasuk.number,
                            aliyahMarkers: markers[address, default: []],
                            pasuk: pasuk
                        )
                    )
                    nextAnchor += 1
                }
                blocks.append(
                    ReadingUnitPerekBlock(
                        key: "\(spec.key)-\(sliceOrdinal)",
                        perekID: slice.perekID,
                        source: referenceResolver.source(perekID: slice.perekID) ?? "",
                        rows: rows
                    )
                )
                sliceOrdinal += 1
            }
        }
        return ReadingUnitTextSection(
            key: spec.key,
            title: spec.title,
            reference: referenceResolver.reference(for: spec.ranges),
            blocks: blocks,
            showsPerekLabels: Set(blocks.map(\.perekID)).count > 1
        )
    }
}
