import Foundation

/// Large, small and severed letters a scribe draws apart from their word.
public struct TorahScrollSpecialLetter: Decodable, Equatable, Sendable {
    public enum Form: String, Decodable, Sendable {
        case large
        case small
        case broken
    }

    public let letter: Int
    public let form: Form
}

/// One word of the scroll, facing the vocalized word read from it.
public struct TorahScrollWord: Equatable, Sendable {
    public let perekID: Int
    public let pasuk: Int
    /// 0-based index into the pasuk's canonical segments.
    public let segmentIndex: Int
    public let pointed: String
    let display: PasukDisplayText
    /// Letters of the scroll; empty when written with the previous word.
    public let written: String
    public let special: TorahScrollSpecialLetter?
    public let inUnit: Bool

    /// The vocalized word in the reader's taamim and divine-name settings.
    public func displayPointed(preferences: ShellPreferenceSnapshot) -> String {
        pointedReading(preferences: preferences).text
    }

    /// Features follow the spoken segments, even when the scroll shows their shared ktiv.
    public func pointedReading(preferences: ShellPreferenceSnapshot) -> NiqqudReading {
        display.formatted(preferences: preferences, verse: (perekID, pasuk))
    }

    /// The scroll letters, honouring the divine-name setting. Matching runs on
    /// the pointed word: without vowels אל "to" and אל the name look the same.
    public func displayWritten(preferences: ShellPreferenceSnapshot) -> String {
        let value = masked(pointed, preferences: preferences)
        guard value != pointed else { return written }
        return TorahScrollLayout.filter(value) { TorahScrollLayout.isLetter($0) || $0 == "'" || $0 == "-" }
    }

    private func masked(_ value: String, preferences: ShellPreferenceSnapshot) -> String {
        DivineNameMasking.maskText(
            value, enabled: preferences.divineNameMaskingEnabled, verse: (perekID: perekID, pasukNumber: pasuk)
        )
    }
}

public struct TorahScrollRow: Equatable, Sendable {
    /// Word groups parted by a closed-section or song space; none when blank.
    public let blocks: [[TorahScrollWord]]
    /// An open section ends the row, leaving its remainder blank.
    public let isOpen: Bool
    /// Shabbat aliyah labels beginning in the row.
    public let aliyot: [String]

    public var pesukim: [TorahScrollWord] { blocks.joined().filter { $0.segmentIndex == 0 } }
}

public struct TorahScrollColumn: Equatable, Identifiable, Sendable {
    /// 1-based column number, 1 to 245.
    public let number: Int
    public let rows: [TorahScrollRow]
    /// Width of the longest row in ems.
    public let width: Double

    public var id: Int { number }
}

/// The Sefer Torah layout: 245 columns of 42 rows, each bounded by the exact
/// canonical words it begins and ends on. The resource is the website's
/// `torah-scroll-layout.json`, unchanged.
public struct TorahScrollLayout: Decodable, Sendable {
    public static let columnCount = 245
    public static let rowsPerColumn = 42
    public static let invertedNun = "\u{05C6}"
    static let shabbatScheme = "shabbat"

    let spelling: [String: String]
    let specialLetters: [String: TorahScrollSpecialLetter]
    let columns: [[String]]

    public static func bundled() throws -> TorahScrollLayout {
        guard let url = Bundle.module.url(forResource: "torah-scroll-layout", withExtension: "json") else {
            throw CocoaError(.fileNoSuchFile)
        }
        return try JSONDecoder().decode(TorahScrollLayout.self, from: Data(contentsOf: url))
    }

    /// Perakim whose segments `columns(for:pesukimByPerek:)` needs. Whole
    /// columns are shown, so these can reach past the parasha itself.
    public func requiredPerekIDs(for unit: ReadingUnit) -> [Int] {
        let perakim = columnIndexes(for: unit).flatMap { index in
            columns[index].flatMap(Self.blocks).flatMap { [$0.start.perek, $0.end.perek] }
        }
        guard let first = perakim.min(), let last = perakim.max() else { return [] }
        return Array(first...last)
    }

    public func columns(
        for unit: ReadingUnit, pesukimByPerek: [Int: [SegmentedPerekPasuk]], aliyahCustom: String? = nil
    ) -> [TorahScrollColumn] {
        let aliyot = Self.aliyot(of: unit, custom: aliyahCustom)
        return columnIndexes(for: unit).map { index in
            let rows = columns[index].map { source -> TorahScrollRow in
                let blocks = Self.blocks(of: source).map { block in
                    words(in: block, unit: unit, pesukimByPerek: pesukimByPerek)
                }
                let starts = blocks.joined().filter { $0.segmentIndex == 0 }
                return TorahScrollRow(
                    blocks: blocks,
                    isOpen: source.hasSuffix("."),
                    aliyot: starts.flatMap { word in
                        aliyot.filter { $0.start.perekID == word.perekID && $0.start.pasuk == word.pasuk }.map(\.label)
                    }
                )
            }
            return TorahScrollColumn(
                number: index + 1, rows: rows, width: rows.map(Self.writtenWidth).reduce(Self.columnWidth, max)
            )
        }
    }

    private func columnIndexes(for unit: ReadingUnit) -> [Int] {
        columns.indices.filter { index in
            let blocks = columns[index].flatMap(Self.blocks)
            guard let first = blocks.first?.start, let last = blocks.last?.end else { return false }
            return unit.ranges.contains { range in
                Coordinate(range.start, missingSegment: 0) <= last
                    && first <= Coordinate(range.end, missingSegment: .max)
            }
        }
    }

    private func words(
        in block: Block, unit: ReadingUnit, pesukimByPerek: [Int: [SegmentedPerekPasuk]]
    ) -> [TorahScrollWord] {
        (block.start.perek...block.end.perek).flatMap { perekID in
            (pesukimByPerek[perekID] ?? []).flatMap { pasuk -> [TorahScrollWord] in
                pasuk.segments.indices.compactMap { index in
                    let coordinate = Coordinate(perek: perekID, pasuk: pasuk.number, segment: index)
                    let segment = pasuk.segments[index]
                    guard block.start <= coordinate, coordinate <= block.end,
                        // A paired qri is read from the ktiv that represents it.
                        segment.type == .ktiv || (segment.type == .qri && segment.pairedOffset == nil)
                    else { return nil }
                    let key = "\(perekID):\(pasuk.number):\(index)"
                    let isNun = segment.value.unicodeScalars.contains("\u{05C6}")
                    let spoken = Self.pointedSegments(pasuk.segments, at: index)
                    return TorahScrollWord(
                        perekID: perekID, pasuk: pasuk.number, segmentIndex: index,
                        pointed: isNun ? Self.invertedNun : spoken.map { $0.value }.joined(separator: " "),
                        display: isNun
                            ? PasukDisplayText(canonical: Self.invertedNun)
                            : Self.display(spoken, perekID: perekID, pasuk: pasuk.number),
                        written: isNun
                            ? Self.invertedNun
                            : spelling[key]
                                ?? Self.filter(segment.value) { Self.isLetter($0) || $0 == "\u{05C4}" },
                        special: specialLetters[key],
                        inUnit: unit.ranges.contains { range in
                            Coordinate(range.start, missingSegment: 0) <= coordinate
                                && coordinate <= Coordinate(range.end, missingSegment: .max)
                        }
                    )
                }
            }
        }
    }

    private static func pointedSegments(
        _ segments: [TanahPasukSegment], at index: Int
    ) -> [(index: Int, value: String)] {
        guard segments[index].type == .ktiv else { return [(index, segments[index].value)] }
        return segments.indices.compactMap { candidate in
            guard segments[candidate].type == .qri, let offset = segments[candidate].pairedOffset,
                candidate + offset == index
            else { return nil }
            return (candidate, segments[candidate].value)
        }
    }

    private static func display(
        _ spoken: [(index: Int, value: String)], perekID: Int, pasuk: Int
    ) -> PasukDisplayText {
        PasukDisplayText(perekID: perekID) { mode in
            var result = NiqqudReading()
            for segment in spoken {
                if !result.text.isEmpty { result.append(NiqqudReading(" ")) }
                result.append(
                    TaamimVariants.reading(
                        perekID: perekID, pasuk: pasuk, segmentIndex: segment.index + 1,
                        canonical: segment.value, mode: mode
                    )
                )
            }
            return result
        }
    }

    private static func aliyot(of unit: ReadingUnit, custom: String?) -> [AliyahBoundary] {
        let layers = unit.aliyahLayers.filter { $0.schemeID == shabbatScheme && $0.joinedReadingLabel == nil }
        let custom = ReadingAliyahSelection.normalizedCustom(custom)
        let layer = layers.first { $0.customID == custom } ?? layers.first { $0.customID == nil }
        return layer?.boundaries ?? []
    }
}

extension TorahScrollLayout {
    private struct Coordinate: Comparable {
        let perek: Int
        let pasuk: Int
        let segment: Int

        init(perek: Int, pasuk: Int, segment: Int) {
            self.perek = perek
            self.pasuk = pasuk
            self.segment = segment
        }

        init(_ source: ScriptureCoordinate, missingSegment: Int) {
            self.init(perek: source.perekID, pasuk: source.pasuk, segment: source.segmentIndex ?? missingSegment)
        }

        init?(_ text: Substring) {
            let parts = text.split(separator: ":").compactMap { Int($0) }
            guard parts.count == 3 else { return nil }
            self.init(perek: parts[0], pasuk: parts[1], segment: parts[2])
        }

        static func < (first: Coordinate, second: Coordinate) -> Bool {
            (first.perek, first.pasuk, first.segment) < (second.perek, second.pasuk, second.segment)
        }
    }

    private struct Block {
        let start: Coordinate
        let end: Coordinate
    }

    /// Row grammar: `start-end` blocks parted by `|` or `/`, and a trailing
    /// `.` when an open section ends the row.
    private static func blocks(of row: String) -> [Block] {
        row.split(whereSeparator: { "|/.".contains($0) }).compactMap { block in
            let ends = block.split(separator: "-").compactMap { Coordinate($0) }
            guard ends.count == 2, ends[0] <= ends[1] else { return nil }
            return Block(start: ends[0], end: ends[1])
        }
    }

    static func isLetter(_ scalar: Unicode.Scalar) -> Bool { ("א"..."ת").contains(scalar) }

    static func filter(_ text: String, _ isIncluded: (Unicode.Scalar) -> Bool) -> String {
        String(String.UnicodeScalarView(text.unicodeScalars.filter(isIncluded)))
    }

    /// Room the common column gives its rows, in ems; songs may need more.
    private static let columnWidth = 19.5
    private static let wordSpace = 0.3
    /// Letter widths of Al Heperek, in ems.
    private static let letterWidths: [Unicode.Scalar: Double] = [
        "א": 0.64, "ב": 0.58, "ג": 0.47, "ד": 0.57, "ה": 0.6, "ו": 0.25, "ז": 0.32, "ח": 0.6, "ט": 0.62,
        "י": 0.25, "כ": 0.55, "ך": 0.57, "ל": 0.51, "מ": 0.64, "ם": 0.61, "נ": 0.4, "ן": 0.25, "ס": 0.61,
        "ע": 0.61, "פ": 0.59, "ף": 0.61, "צ": 0.56, "ץ": 0.56, "ק": 0.59, "ר": 0.54, "ש": 0.71, "ת": 0.63
    ]

    private static func writtenWidth(_ row: TorahScrollRow) -> Double {
        let words = row.blocks.joined().map(\.written).filter { !$0.isEmpty }
        let letters = words.joined().unicodeScalars.reduce(0) { $0 + (letterWidths[$1] ?? 0) }
        return letters + Double(max(words.count - 1, 0)) * wordSpace
    }
}
