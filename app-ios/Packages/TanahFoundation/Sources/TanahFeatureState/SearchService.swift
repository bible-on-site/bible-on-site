import Foundation

public enum SearchKind: CaseIterable, Hashable, Sendable {
    case screen, author, perek, pasuk, perush, articles, tanahpedia

    public var label: String {
        switch self {
        case .screen: return "מסך"
        case .author: return "רב"
        case .perek: return "פרק"
        case .pasuk: return "תוכן פסוק"
        case .perush: return "תוכן פירוש"
        case .articles: return "תוכן מאמרים"
        case .tanahpedia: return "תנכפדיה"
        }
    }

    public var unavailableMessage: String? {
        switch self {
        case .perush: return "לחיפוש בפירושים, הורידו את הפירושים בהגדרות"
        case .articles, .tanahpedia: return "חיפוש \(label) זמין רק עם חיבור רשת"
        default: return nil
        }
    }
}

public enum SearchDestination: Equatable, Sendable {
    case home
    case index
    case route(ShellRoute)
}

public struct SearchHit: Identifiable, Equatable, Sendable {
    public let id: String
    public let kind: SearchKind
    public let title: String
    public let snippet: String
    public let destination: SearchDestination
}

public struct SearchResponse: Equatable, Sendable {
    public var hits: [SearchHit] = []
    public var notices: [String] = []
    public var scriptureUnavailable = false

    public init() {}
}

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

public actor SearchService {
    private let catalogService: PerekCatalogService
    private var verseIndex: Task<[IndexedVerse], Error>?

    public init(catalogService: PerekCatalogService) {
        self.catalogService = catalogService
    }

    public nonisolated static var suggestions: [SearchHit] { Array(screens.prefix(4).map(\.hit)) }

    public func search(
        _ phrase: String,
        kinds: Set<SearchKind> = Set(SearchKind.allCases),
        authors: [ReaderAuthor],
        todayDateNumber: Int,
        limit: Int = 10
    ) async throws -> SearchResponse {
        let query = SearchText.normalize(String(phrase.prefix(512)))
        var response = SearchResponse()
        guard !query.isEmpty else { return response }
        let limit = min(max(limit, 1), 50)
        response.notices = SearchKind.allCases.filter { kinds.contains($0) }.compactMap(\.unavailableMessage)
        if kinds.contains(.screen) {
            response.hits.append(contentsOf: Self.screens.filter { Self.matches(query, in: $0.terms) }.map(\.hit))
        }
        if kinds.contains(.author) {
            response.hits.append(contentsOf: Self.authorHits(query: query, authors: authors))
        }
        guard response.hits.count < limit else {
            response.hits = Array(response.hits.prefix(limit))
            return response
        }
        guard kinds.contains(.perek) || kinds.contains(.pasuk) else { return response }
        let remaining = limit - response.hits.count
        var perakim: [SearchHit] = []
        var pesukim: [SearchHit] = []
        do {
            let catalog = try await catalogService.loadCatalog(todayDateNumber: todayDateNumber)
            if kinds.contains(.perek) {
                perakim = Self.perekHits(query: query, catalog: catalog)
            }
            if kinds.contains(.pasuk) {
                let verses = try await verses()
                pesukim = try Self.verseHits(query: query, catalog: catalog, verses: verses, limit: remaining)
            }
        } catch {
            try Task.checkCancellation()
            response.scriptureUnavailable = true
        }
        try Task.checkCancellation()
        response.hits.append(contentsOf: Self.interleavedHits(perakim: perakim, pesukim: pesukim, limit: remaining))
        return response
    }

    private nonisolated static func interleavedHits(
        perakim: [SearchHit], pesukim: [SearchHit], limit: Int
    ) -> [SearchHit] {
        var hits: [SearchHit] = []
        for index in 0..<min(limit, max(perakim.count, pesukim.count)) {
            if index < perakim.count { hits.append(perakim[index]) }
            if index < pesukim.count, hits.count < limit { hits.append(pesukim[index]) }
            if hits.count == limit { break }
        }
        return hits
    }

    private func verses() async throws -> [IndexedVerse] {
        if let verseIndex { return try await verseIndex.value }
        let task = Task {
            try await catalogService.searchableVerses().map {
                IndexedVerse(perekID: $0.perekID, verse: $0.verse, text: SearchText.normalize($0.verse.text))
            }
        }
        verseIndex = task
        do {
            return try await task.value
        } catch {
            verseIndex = nil
            throw error
        }
    }

    private struct IndexedVerse: Sendable {
        let perekID: Int
        let verse: PerekPasuk
        let text: String
    }

    private nonisolated static func verseHits(
        query: String, catalog: PerekCatalog, verses: [IndexedVerse], limit: Int
    ) throws -> [SearchHit] {
        let terms = query.split(separator: " ")
        let phrase = " \(query) "
        var exact: [SearchHit] = []
        var words: [SearchHit] = []
        var prefixes: [SearchHit] = []
        for (index, item) in verses.enumerated() {
            if index.isMultiple(of: 256) { try Task.checkCancellation() }
            let text = " \(item.text) "
            if text.contains(phrase) {
                exact.append(pasukHit(item, catalog: catalog))
                if exact.count == limit { break }
            } else if words.count < limit, terms.allSatisfy({ text.contains(" \($0) ") }) {
                words.append(pasukHit(item, catalog: catalog))
            } else if prefixes.count < limit, terms.allSatisfy({ text.contains(" \($0)") }) {
                prefixes.append(pasukHit(item, catalog: catalog))
            }
        }
        return Array((exact + words + prefixes).prefix(limit))
    }

    private nonisolated static func pasukHit(_ item: IndexedVerse, catalog: PerekCatalog) -> SearchHit {
        let verse = item.verse
        let source = catalog.perek(item.perekID)?.source ?? "פרק \(item.perekID)"
        return SearchHit(
            id: "pasuk-\(item.perekID)-\(verse.number)", kind: .pasuk,
            title: "\(source) \(HebrewNumerals.letters(for: verse.number))", snippet: verse.text,
            destination: .route(.calendarReader(.calendar(perekID: item.perekID, pasukNumber: verse.number)))
        )
    }

    private nonisolated static func authorHits(query: String, authors: [ReaderAuthor]) -> [SearchHit] {
        let needle = query.hasPrefix("הרב ") ? String(query.dropFirst(4)) : query
        return authors.filter { SearchText.normalize($0.name).contains(needle) }.map {
            SearchHit(
                id: "author-\($0.id)", kind: .author, title: $0.name, snippet: $0.details,
                destination: .route(.authorDetail(authorID: $0.id, authorName: $0.name))
            )
        }
    }

    private nonisolated static func perekHits(query: String, catalog: PerekCatalog) -> [SearchHit] {
        var exact: [PerekCatalogEntry] = []
        var broad: [PerekCatalogEntry] = []
        for entry in catalog.entries {
            let source = SearchText.normalize(entry.source)
            let additional = entry.additional.map { HebrewNumerals.letters(for: $0) + " " } ?? ""
            let numericSource = SearchText.normalize("\(entry.seferName) \(additional)\(entry.perekNumber)")
            if query == String(entry.perekID) || query == source || query == numericSource {
                exact.append(entry)
            } else if matches(query, in: "\(source) \(entry.header) \(entry.perekNumber)") {
                broad.append(entry)
            }
        }
        return (exact + broad).map {
            SearchHit(
                id: "perek-\($0.perekID)", kind: .perek, title: $0.source, snippet: $0.header,
                destination: .route(.calendarReader(.calendar(perekID: $0.perekID)))
            )
        }
    }

    private nonisolated static func matches(_ query: String, in text: String) -> Bool {
        let normalized = SearchText.normalize(text)
        return query.split(separator: " ").allSatisfy { normalized.contains($0) }
    }
}

extension SearchService {
    private struct Screen: Sendable {
        let hit: SearchHit
        let terms: String

        init(_ id: String, _ title: String, _ subtitle: String, _ destination: SearchDestination, _ aliases: String) {
            hit = SearchHit(id: id, kind: .screen, title: title, snippet: subtitle, destination: destination)
            terms = "\(title) \(subtitle) \(aliases)"
        }
    }

    private nonisolated static let screens: [Screen] = [
        Screen("calendar", "לוח שנה", "לוח הלימוד והפרק לפי תאריך", .route(.calendar), "calendar date לוח לימוד יומי"),
        Screen("masora", "מסורה", "חלוקה מסורתית", .route(.masora), "masora פרשיות"),
        Screen("authors", "רבנים וכותבים", "לימוד ומאמרים מזוויות נוספות", .route(.authors), "authors מאמרים"),
        Screen("index", "ניווט בתנ\"ך", "בחירת ספר ופרק", .index, "index bible חיפוש אינדקס"),
        Screen("preferences", "העדפות", "הגדרות התצוגה והלימוד", .route(.preferences), "settings preferences גופן"),
        Screen("tanahpedia", "תנכפדיה", "אנשים, מקומות ומושגים", .route(.tanahpedia), "encyclopedia מפה"),
        Screen("parasha", "פרשת השבוע", "פרשות התורה", .route(.parashaList), "parasha פרשה שבוע תורה"),
        Screen("moadim", "מועדים", "לימוד לחגים ולמועדים", .route(.moadim), "holidays חגים חג"),
        Screen("bulletin", "עלון יומי", "דף הלימוד היומי", .route(.dailyBulletin), "bulletin"),
        Screen("contact", "צור קשר", "יצירת קשר עם צוות המיזם", .route(.contact), "contact משוב עזרה תמיכה"),
        Screen("donations", "תרומות", "תמיכה במיזם", .route(.donations), "donate תרומה"),
        Screen("terms", "תנאי שימוש", "תנאי השימוש והפרטיות", .route(.terms), "terms privacy פרטיות"),
        Screen("home", "בית", "מסך הבית", .home, "home ראשי")
    ]
}
