import Foundation

public enum SearchText {
    public static func normalize(_ text: String) -> String {
        let folded = text.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: nil)
        let unquoted = folded.unicodeScalars.filter {
            !($0.properties.isDiacritic || "\"'׳״".unicodeScalars.contains($0))
        }
        let separated = unquoted.map { "־׀׃׆".unicodeScalars.contains($0) ? " " : String($0) }.joined()
        return
            separated
            .split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }
}
