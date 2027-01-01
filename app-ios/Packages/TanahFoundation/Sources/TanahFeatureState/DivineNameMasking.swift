import Foundation

public enum DivineNameMasking {
    public enum YhwhStyle: Sendable {
        case heh, dalet
        case custom(String)
    }

    public enum ElohimStyle: Sendable {
        case asIs, hyphen, elokim
        case custom(String)
    }

    public enum ShaddaiStyle: Sendable {
        case asIs, hyphen
        case custom(String)
    }

    public struct Options: Sendable {
        public static let `default` = Options()

        public var yhwh: YhwhStyle = .heh
        public var elohim: ElohimStyle = .hyphen
        public var maskEl = true
        public var shaddai: ShaddaiStyle = .asIs

        public init() {}
    }

    private enum Name {
        case yhwh, elohim, elName, shaddai
    }

    private struct Form {
        let name: Name
        let prefixLength: Int
        let stem: String
    }

    private static let forms: [String: Form] = {
        var forms: [String: Form] = [:]
        let clitics = "ובכלמהש".map(String.init)
        let prefixes = [""] + clitics + clitics.flatMap { first in clitics.map { first + $0 } }
        let elPrefixes = ["", "ו"] + "בכלמה".flatMap { [String($0), "ו\($0)"] }
        let elohimStems = [
            ("אלהי", ["", "ם", "ו", "ך", "יך", "כם", "כן", "נו", "ה", "הו", "הם", "הן", "מו"]),
            ("אלוה", ["", "י", "יך", "יו", "יכם", "יכן", "ינו", "ה", "הו", "הם", "הן"]),
            ("אלה", ["א", "יא", "ה", "הם", "הון", "ין", "ך", "כם", "כון", "ו", "הו", "נא"])
        ]

        func register(_ name: Name, _ stem: String, _ suffixes: [String], _ prefixes: [String]) {
            for prefix in prefixes {
                for suffix in suffixes {
                    let key = prefix + stem + suffix
                    if forms[key] == nil {
                        forms[key] = Form(name: name, prefixLength: prefix.count, stem: stem)
                    }
                }
            }
        }

        register(.yhwh, "יהוה", [""], prefixes)
        for (stem, suffixes) in elohimStems {
            register(.elohim, stem, suffixes, prefixes)
        }
        register(.elName, "אל", [""], elPrefixes)
        register(.shaddai, "שדי", [""], prefixes)
        return forms
    }()

    public static func maskText(
        _ text: String, enabled: Bool, options: Options = .default, verse: (perekID: Int, pasukNumber: Int)? = nil
    ) -> String {
        guard enabled, !text.isEmpty else {
            return text
        }
        let demonstrative = verse.flatMap { demonstrativeEl(perekID: $0.perekID, pasukNumber: $0.pasukNumber) }
        var result = ""
        var start = text.unicodeScalars.startIndex
        for index in text.unicodeScalars.indices
        where text.unicodeScalars[index] == " " || text.unicodeScalars[index] == "־" {
            result += maskWord(text.unicodeScalars[start..<index], options: options, demonstrative: demonstrative)
            result.unicodeScalars.append(text.unicodeScalars[index])
            start = text.unicodeScalars.index(after: index)
        }
        result += maskWord(text.unicodeScalars[start...], options: options, demonstrative: demonstrative)
        return result
    }

    private static func demonstrativeEl(perekID: Int, pasukNumber: Int) -> String? {
        switch (perekID, pasukNumber) {
        case (19, 8), (19, 25), (26, 3), (26, 4), (108, 27), (157, 42), (160, 22), (172, 11):
            return "האל"
        case (846, 15), (884, 8):
            return "אל"
        default:
            return nil
        }
    }

    private static func maskWord(
        _ word: String.UnicodeScalarView.SubSequence, options: Options, demonstrative: String?
    ) -> String {
        var end = word.endIndex
        while end > word.startIndex {
            let last = word[word.index(before: end)]
            if isHebrewLetter(last) || isMark(last) || isPresentationForm(last) {
                break
            }
            end = word.index(before: end)
        }
        let body = word[..<end]
        let decomposed =
            body.contains(where: isPresentationForm)
            ? String(body).decomposedStringWithCanonicalMapping
            : String(body)
        var letters = String.UnicodeScalarView()
        var marks: [[Unicode.Scalar]] = []
        for scalar in decomposed.unicodeScalars {
            if isHebrewLetter(scalar), letters.count < 9 {
                letters.append(scalar)
                marks.append([])
            } else if isMark(scalar), !marks.isEmpty {
                marks[marks.count - 1].append(scalar)
            } else {
                return String(word)
            }
        }
        let token = String(letters)
        guard token != demonstrative, let form = forms[token] else {
            return String(word)
        }
        // Matching is mark-blind, but letters that survive the transform keep their marks.
        let markedLetters = zip(letters, marks).map { letter, letterMarks in
            var marked = String.UnicodeScalarView()
            marked.append(letter)
            marked.append(contentsOf: letterMarks)
            return String(marked)
        }
        let stemStart = form.prefixLength
        let stemEnd = stemStart + form.stem.count
        let stem = Array(markedLetters[stemStart..<stemEnd])
        guard let replacement = replacement(form, stem: stem, marks: marks, options: options) else {
            return String(word)
        }
        let prefix = markedLetters.prefix(form.prefixLength).joined()
        let suffix = markedLetters.dropFirst(stemEnd).joined()
        return prefix + replacement + suffix + String(word[end...])
    }

    private static func replacement(
        _ form: Form, stem: [String], marks: [[Unicode.Scalar]], options: Options
    ) -> String? {
        let start = form.prefixLength
        switch form.name {
        case .yhwh:
            return yhwh(style: options.yhwh, stem: stem)
        case .elohim:
            return elohim(stem: stem, style: options.elohim)
        case .elName:
            return options.maskEl && (marks[start].contains("\u{05B5}") || !marks[start].contains(where: isNiqqud))
                ? hyphenated(stem, at: 1) : nil
        case .shaddai:
            guard !marks[start].contains("\u{05C2}"),
                marks[start + 1].contains("\u{05BC}") || !marks[start...].joined().contains(where: isNiqqud)
            else {
                return nil
            }
            return shaddai(style: options.shaddai, stem: stem)
        }
    }

    private static func yhwh(style: YhwhStyle, stem: [String]) -> String? {
        switch style {
        case .heh: return chantedReplacement("ה'", stem: stem)
        case .dalet: return chantedReplacement("ד'", stem: stem)
        case .custom(let value): return custom(value, stem: stem)
        }
    }

    private static func elohim(stem: [String], style: ElohimStyle) -> String? {
        switch style {
        case .asIs: return nil
        case .hyphen: return hyphenated(stem, at: 1)
        case .elokim: return elokimStem(stem)
        case .custom(let value): return custom(value, stem: stem)
        }
    }

    private static func shaddai(style: ShaddaiStyle, stem: [String]) -> String? {
        switch style {
        case .asIs: return nil
        case .hyphen: return hyphenated(stem, at: 2)
        case .custom(let value): return custom(value, stem: stem)
        }
    }

    private static func custom(_ value: String, stem: [String]) -> String? {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : chantedReplacement(trimmed, stem: stem)
    }

    private static func hyphenated(_ stem: [String], at index: Int) -> String {
        stem.prefix(index).joined() + "-" + stem.dropFirst(index).joined()
    }

    /// אלוהים→אלוקים convention: first ה→ק. A stem-final ה is restored after it
    /// and takes back its mappiq; the vowel is read with the ק.
    private static func elokimStem(_ stem: [String]) -> String {
        guard let hehIndex = stem.firstIndex(where: { $0.unicodeScalars.first == "ה" }) else {
            return stem.joined()
        }
        let isFinal = hehIndex == stem.count - 1
        var kofMarks = String.UnicodeScalarView()
        var mappiq: Unicode.Scalar?
        for mark in stem[hehIndex].unicodeScalars.dropFirst() {
            if isFinal, mark == "\u{05BC}", mappiq == nil {
                mappiq = mark
            } else {
                kofMarks.append(mark)
            }
        }
        var replacement = "ק" + String(kofMarks)
        if isFinal {
            replacement += "ה" + (mappiq.map(String.init) ?? "")
        }
        return stem.prefix(hehIndex).joined() + replacement + stem.dropFirst(hehIndex + 1).joined()
    }

    /// Whole-stem replacements cannot carry the stem's vowels. They do carry
    /// its taamim — meteg included, because silluq is written with it — once
    /// each, on the last Hebrew letter of the replacement.
    private static func chantedReplacement(_ replacement: String, stem: [String]) -> String {
        var seen: Set<Unicode.Scalar> = []
        var taamim = String.UnicodeScalarView()
        for letter in stem {
            for scalar in letter.unicodeScalars where isTaam(scalar) && seen.insert(scalar).inserted {
                taamim.append(scalar)
            }
        }
        let scalars = replacement.unicodeScalars
        var end = scalars.endIndex
        while end > scalars.startIndex {
            let previous = scalars.index(before: end)
            if isHebrewLetter(scalars[previous]) {
                break
            }
            end = previous
        }
        guard end > scalars.startIndex else {
            return replacement
        }
        return String(scalars[..<end]) + String(taamim) + String(scalars[end...])
    }

    private static func isHebrewLetter(_ scalar: Unicode.Scalar) -> Bool {
        ("א"..."ת").contains(scalar)
    }

    private static func isMark(_ scalar: Unicode.Scalar) -> Bool {
        scalar.properties.generalCategory == .nonspacingMark || scalar.properties.generalCategory == .spacingMark
    }

    private static func isNiqqud(_ scalar: Unicode.Scalar) -> Bool {
        (0x05B0...0x05BD).contains(scalar.value) || scalar.value == 0x05C7
    }

    /// Cantillation accents, and the meteg that also writes silluq.
    private static func isTaam(_ scalar: Unicode.Scalar) -> Bool {
        (0x0591...0x05AE).contains(scalar.value) || scalar.value == 0x05BD
    }

    private static func isPresentationForm(_ scalar: Unicode.Scalar) -> Bool {
        (0xFB1D...0xFB4F).contains(scalar.value)
    }
}
