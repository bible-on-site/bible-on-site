import Foundation

/// Ordinary Hebrew text plus feature bits by grapheme offset. The string is
/// usable as-is for copying, accessibility and fonts without stylistic sets.
public struct NiqqudReading: Equatable, Sendable {
    public private(set) var text: String
    public private(set) var features: [Int: UInt8] = [:]

    public init(_ text: String = "") {
        self.text = text
    }

    mutating func append(_ reading: NiqqudReading) {
        if !reading.features.isEmpty {
            let offset = text.count
            for (index, flags) in reading.features {
                features[offset + index] = flags
            }
        }
        text += reading.text
    }

    func masked(enabled: Bool, verse: (perekID: Int, pasukNumber: Int)?) -> Self {
        guard enabled else { return self }
        let masked = DivineNameMasking.maskText(text, enabled: true, verse: verse)
        guard masked != text else { return self }
        var result = Self(masked)
        // Masking a name can shorten a word. Retain features only on unchanged
        // tokens and advance both offsets at the original word boundaries.
        var offset = 0
        var newOffset = 0
        let boundary: (Character) -> Bool = { $0 == " " || $0 == "־" }
        let before = text.split(omittingEmptySubsequences: false, whereSeparator: boundary)
        let after = masked.split(omittingEmptySubsequences: false, whereSeparator: boundary)
        guard before.count == after.count else { return result }
        for (old, new) in zip(before, after) {
            if old == new {
                for index in 0..<old.count {
                    result.features[newOffset + index] = features[offset + index]
                }
            }
            offset += old.count + 1
            newOffset += new.count + 1
        }
        return result
    }

    private struct Edition: Decodable {
        let version: Int
        let chapters: [[String]]
    }

    private static let chapters: [[String]] = {
        guard let url = Bundle.main.url(forResource: "reading", withExtension: "json"),
            let data = try? Data(contentsOf: url),
            let edition = try? JSONDecoder().decode(Edition.self, from: data), edition.version == 1
        else { return [] }
        return edition.chapters
    }()

    static func at(perekID: Int, pasuk: Int, segment: Int, canonical: String) -> Self {
        guard perekID > 0, perekID <= chapters.count, pasuk > 0, pasuk <= chapters[perekID - 1].count,
            segment > 0
        else { return Self(canonical) }
        let verse = chapters[perekID - 1][pasuk - 1]
        let tokens = verse.split(separator: ".", omittingEmptySubsequences: false)
        guard segment <= tokens.count else { return Self(canonical) }
        return apply(String(tokens[segment - 1]), to: canonical)
    }

    static func apply(_ token: String, to word: String) -> Self {
        let hash = word.utf16.reduce(UInt16(0)) { $0 &* 31 &+ $1 }
        let code = token.unicodeScalars
        guard code.count > 4, UInt16(String(code.prefix(4)), radix: 16) == hash else { return Self(word) }
        var mask: [UInt8] = []
        var edits: [Int: String] = [:]
        var position: Int?
        for scalar in code.dropFirst(4) {
            if position == nil, scalar == "@" {
                position = -1
            } else if position == nil, (48...55).contains(scalar.value) {
                mask.append(UInt8(scalar.value - 48))
            } else if let previous = position, (65...90).contains(scalar.value) {
                let index = Int(scalar.value) - 65
                guard index > previous else { return Self(word) }
                position = index
                edits[index] = ""
            } else if let index = position, index >= 0, isMark(scalar) {
                edits[index]?.unicodeScalars.append(scalar)
            } else {
                return Self(word)
            }
        }
        guard position != -1 else { return Self(word) }
        return render(word, edits: edits, mask: mask)
    }

    private static func isMark(_ scalar: Unicode.Scalar) -> Bool {
        switch scalar.value {
        case 0x0591...0x05BD, 0x05BF, 0x05C1, 0x05C2, 0x05C4, 0x05C5, 0x05C7, 0x034F, 0x200C, 0x200D:
            return true
        default:
            return false
        }
    }

    private static func render(_ word: String, edits: [Int: String], mask: [UInt8]) -> Self {
        var result = Self()
        var count = 0
        var replacing = false
        for scalar in word.unicodeScalars {
            if (0x05D0...0x05EA).contains(scalar.value) {
                if count < mask.count, mask[count] != 0 { result.features[result.text.count] = mask[count] }
                result.text.unicodeScalars.append(scalar)
                if let marks = edits[count] { result.text += marks }
                replacing = edits[count] != nil
                count += 1
            } else if !replacing || !isMark(scalar) {
                result.text.unicodeScalars.append(scalar)
            }
        }
        guard mask.count <= count, edits.keys.allSatisfy({ $0 < count }), result.validFeatures else {
            return Self(word)
        }
        return result
    }

    private var validFeatures: Bool {
        guard !features.isEmpty else { return true }
        var pair: [UInt32] = []
        for (offset, letter) in text.enumerated() {
            guard let flags = features[offset] else { continue }
            let marks = letter.unicodeScalars
            if flags & 1 != 0, !marks.contains("\u{05B0}") { return false }
            if flags & 2 != 0, !marks.contains("\u{05BC}") { return false }
            if flags & 4 != 0 {
                let accents = marks.filter { $0.value == 0x05A8 || $0.value == 0x0599 }
                guard accents.count == 1, let accent = accents.first else { return false }
                pair.append(accent.value)
            }
        }
        return pair.isEmpty || pair == [0x05A8, 0x0599]
    }
}
