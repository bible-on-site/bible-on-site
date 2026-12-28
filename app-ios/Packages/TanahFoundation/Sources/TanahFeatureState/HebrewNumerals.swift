import Foundation

/// Hebrew numeral conversion used by canonical source references. Source
/// strings use plain letters without geresh or gershayim, and the divine-name
/// pairs יה/יו are replaced by טו/טז exactly as in the existing application.
public enum HebrewNumerals {
    private static let values: [(value: Int, letter: Character)] = [
        (400, "ת"),
        (300, "ש"),
        (200, "ר"),
        (100, "ק"),
        (90, "צ"),
        (80, "פ"),
        (70, "ע"),
        (60, "ס"),
        (50, "נ"),
        (40, "מ"),
        (30, "ל"),
        (20, "כ"),
        (10, "י"),
        (9, "ט"),
        (8, "ח"),
        (7, "ז"),
        (6, "ו"),
        (5, "ה"),
        (4, "ד"),
        (3, "ג"),
        (2, "ב"),
        (1, "א")
    ]

    public static func letters(for number: Int) -> String {
        guard number > 0 else {
            return ""
        }

        var remaining = number
        var result = ""
        while remaining >= 400 {
            result.append("ת")
            remaining -= 400
        }
        for entry in values where entry.value < 400 {
            while remaining >= entry.value {
                result.append(entry.letter)
                remaining -= entry.value
            }
        }
        return
            result
            .replacingOccurrences(of: "יה", with: "טו")
            .replacingOccurrences(of: "יו", with: "טז")
    }
}
