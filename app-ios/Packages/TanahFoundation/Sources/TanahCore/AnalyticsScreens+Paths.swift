import Foundation

extension AnalyticsScreens {
    // MARK: - Canonical path construction

    static func sharedPath(for family: AnalyticsScreenFamily) -> String? {
        if let path = directSharedPaths[family] {
            return path
        }
        guard let segments = segmentedSharedPaths[family] else {
            return nil
        }
        return canonicalPath(segments)
    }

    static func authorPath(authorName: String?) -> String? {
        guard let slug = authorSlug(authorName: authorName) else {
            return nil
        }
        return canonicalPath(["929", "authors", slug])
    }

    /// Builds an encoded absolute pathname from decoded path segments. The
    /// segment validation prevents path traversal and control characters;
    /// ordinary punctuation is percent-encoded rather than interpreted.
    static func canonicalPath(_ segments: [String]) -> String? {
        var encodedSegments: [String] = []
        for segment in segments {
            guard isSafePathSegment(segment) else {
                return nil
            }
            encodedSegments.append(encodeURIComponent(segment))
        }
        return "/" + encodedSegments.joined(separator: "/")
    }

    /// Builds a path for a canonical metadata slug. Slugs are decoded path
    /// segments, so separators and ordinary punctuation are percent-encoded
    /// as data exactly as the website's `encodeURIComponent` builders encode
    /// them. Tightly controlled reading-division slugs additionally reject
    /// URL syntax that would indicate private navigation state or an already
    /// encoded value.
    static func canonicalSlugPath(
        root: String,
        slug: String?,
        requiresPlainDivisionSlug: Bool = false
    ) -> String? {
        guard let slug,
            isSafePathSegment(slug),
            !requiresPlainDivisionSlug || isPlainDivisionSlug(slug)
        else {
            return nil
        }
        return canonicalPath([root, slug])
    }

    /// The website's `sanitizeForUrl` author transform: ASCII quotes and
    /// Hebrew geresh are removed, outer whitespace is trimmed, inner spacing
    /// remains significant, then `encodeURIComponent` is applied.
    private static func authorSlug(authorName: String?) -> String? {
        guard var slug = authorName else {
            return nil
        }
        slug.removeAll { character in
            character == "\"" || character == "'" || character == "׳"
        }
        slug = slug.trimmingCharacters(in: .whitespacesAndNewlines)
        return slug.isEmpty ? nil : slug
    }

    private static func isSafePathSegment(_ segment: String) -> Bool {
        guard !segment.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
            segment != ".",
            segment != ".."
        else {
            return false
        }
        return !segment.unicodeScalars.contains { CharacterSet.controlCharacters.contains($0) }
    }

    private static func isPlainDivisionSlug(_ slug: String) -> Bool {
        !slug.contains(where: { character in
            character == "/" || character == "\\" || character == "?" || character == "#" || character == "%"
        })
    }

    /// JavaScript `encodeURIComponent`: alphanumerics and
    /// `- _ . ! ~ * ' ( )` remain literal; every other UTF-8 byte becomes an
    /// uppercase percent triplet. Hebrew therefore uses the same encoding the
    /// browser places in `location.href` and GA4 receives from the website.
    private static func encodeURIComponent(_ value: String) -> String {
        let hexadecimal = Array("0123456789ABCDEF")
        var output = ""
        output.reserveCapacity(value.utf8.count * 3)
        for byte in value.utf8 {
            if isURIComponentUnescaped(byte) {
                output.append(Character(UnicodeScalar(byte)))
            } else {
                output.append("%")
                output.append(hexadecimal[Int(byte >> 4)])
                output.append(hexadecimal[Int(byte & 0x0F)])
            }
        }
        return output
    }

    private static func isURIComponentUnescaped(_ byte: UInt8) -> Bool {
        switch byte {
        case 48...57, 65...90, 97...122, 33, 39, 40, 41, 42, 45, 46, 95, 126:
            return true
        default:
            return false
        }
    }

    private static let directSharedPaths: [AnalyticsScreenFamily: String] = [
        .homePage: "/",
        .homeSearchPage: "/search",
        .authorsPage: "/929/authors",
        .tanahpediaPage: "/pedia",
        .dailyBulletinPage: "/dailyBulletin",
        .contactPage: "/contact",
        .donationsPage: "/donation",
        .termsPage: "/tos"
    ]

    private static let segmentedSharedPaths: [AnalyticsScreenFamily: [String]] = [
        .parashaListPage: ["פרשה"],
        .masoraListPage: ["מסורה"],
        .moadimListPage: ["מועדים"],
        .learningCalendarPage: ["לוח"]
    ]
}
