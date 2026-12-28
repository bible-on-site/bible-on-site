import Foundation
import TanahPlatform

public enum PerekCatalogServiceError: Error, Equatable, Sendable {
    case contentUnavailable(ContentDatabaseUnavailableReason)
    case catalogMissing
    case malformedPasukContent
}

/// Local-first catalog boundary. Opening the service database performs the
/// packaged-content adoption and validation gate before any SQLite read; the
/// network is never involved.
public actor PerekCatalogService {
    public typealias DatabaseOpener = @Sendable () async -> ContentDatabaseOpenResult

    private let openDatabase: DatabaseOpener
    private var database: SQLiteDatabase?
    private var catalog: PerekCatalog?

    public init(openDatabase: @escaping DatabaseOpener) {
        self.openDatabase = openDatabase
    }

    public init(bundledDatabase: BundledContentDatabase) {
        openDatabase = {
            await bundledDatabase.open()
        }
    }

    public func loadCatalog(todayDateNumber: Int) async throws -> PerekCatalog {
        if let catalog {
            return catalog
        }

        let database = try await requiredDatabase()
        let schedule = try await loadSchedule(database: database)
        let displayCycle: Int
        if schedule.confirmedCycleCount > 0 {
            displayCycle = try schedule.cycleForDateOrUpcoming(todayDateNumber).number
        } else {
            displayCycle = try await latestStoredCycle(database: database)
        }
        let entries = try await loadEntries(database: database, displayCycle: displayCycle)
        guard !entries.isEmpty else {
            throw PerekCatalogServiceError.catalogMissing
        }
        let loaded = PerekCatalog(entries: entries, schedule: schedule, displayCycle: displayCycle)
        catalog = loaded
        return loaded
    }

    /// Counts distinct pesukim without materializing every segment. Segment
    /// rows repeat a pasuk for qri/ktiv and parasha-break values.
    public func pasukCount(perekID: Int) async throws -> Int {
        let database = try await requiredDatabase()
        let rows = try await database.query(
            "SELECT COUNT(DISTINCT pasuk_id) AS pasuk_count FROM tanah_pasuk_segment WHERE perek_id = ?",
            parameters: [.integer(Int64(perekID))]
        )
        return rows.first.flatMap { sqliteIntegerValue($0["pasuk_count"]) } ?? 0
    }

    /// Reads the canonical qri words for display, falling back to ktiv only
    /// when a fixture or legacy pack has no qri rows at all. Segment rows are
    /// word-sized values in stable SQLite id order.
    public func pesukim(perekID: Int) async throws -> [PerekPasuk] {
        if TaamimVariants.isPassagePerek(perekID) {
            return try await passagePesukim(perekID: perekID)
        }
        let database = try await requiredDatabase()
        let qri = try await loadPesukim(database: database, perekID: perekID, segmentType: "qri")
        guard qri.isEmpty else {
            return qri
        }
        return try await loadPesukim(database: database, perekID: perekID, segmentType: "ktiv")
    }

    /// Reads the complete canonical segment sequence for segment-accurate
    /// division rendering. Missing values or unknown segment kinds are corrupt
    /// content, not a cue to invent replacement text.
    public func segmentedPesukim(perekID: Int) async throws -> [SegmentedPerekPasuk] {
        try await segmentedPesukim(perekIDs: [perekID])[perekID] ?? []
    }

    /// Batch variant keeps large multi-perek masora units on one SQLite scan
    /// while preserving every requested perek key, including an empty corpus.
    public func segmentedPesukim(perekIDs requestedPerekIDs: [Int]) async throws -> [Int: [SegmentedPerekPasuk]] {
        let perekIDs = Array(Set(requestedPerekIDs)).sorted()
        guard !perekIDs.isEmpty else {
            return [:]
        }
        let database = try await requiredDatabase()
        let placeholders = perekIDs.map { _ in "?" }.joined(separator: ", ")
        let rows = try await database.query(
            "SELECT s.perek_id AS perek_id, s.pasuk_id AS pasuk_id, "
                + "s.segment_type AS segment_type, v.value AS value, o.qri_ktiv_offset AS qri_ktiv_offset "
                + "FROM tanah_pasuk_segment s "
                + "LEFT JOIN tanah_pasuk_segment_value v ON v.id = s.id "
                + "LEFT JOIN tanah_pasuk_segment_qri_ktiv_offset o ON o.id = s.id "
                + "WHERE s.perek_id IN (\(placeholders)) "
                + "ORDER BY s.perek_id, s.pasuk_id, s.id",
            parameters: perekIDs.map { .integer(Int64($0)) }
        )
        var segmentsByPerek: [Int: [Int: [TanahPasukSegment]]] = [:]
        for row in rows {
            guard let perekID = sqliteIntegerValue(row["perek_id"]),
                perekID > 0,
                let pasuk = sqliteIntegerValue(row["pasuk_id"]),
                pasuk > 0,
                let rawType = sqliteStringValue(row["segment_type"]),
                let type = TanahPasukSegmentType(rawValue: rawType)
            else {
                throw PerekCatalogServiceError.malformedPasukContent
            }
            let value = sqliteStringValue(row["value"]) ?? ""
            if type == .qri || type == .ktiv, value.isEmpty {
                throw PerekCatalogServiceError.malformedPasukContent
            }
            segmentsByPerek[perekID, default: [:]][pasuk, default: []].append(
                TanahPasukSegment(
                    type: type,
                    value: type == .qri || type == .ktiv ? value : "",
                    pairedOffset: sqliteIntegerValue(row["qri_ktiv_offset"])
                )
            )
        }
        var result: [Int: [SegmentedPerekPasuk]] = [:]
        for perekID in perekIDs {
            let segmentsByPasuk = segmentsByPerek[perekID] ?? [:]
            result[perekID] = segmentsByPasuk.keys.sorted().map { pasuk in
                SegmentedPerekPasuk(number: pasuk, segments: segmentsByPasuk[pasuk, default: []])
            }
        }
        return result
    }

    private func loadPesukim(
        database: SQLiteDatabase,
        perekID: Int,
        segmentType: String
    ) async throws -> [PerekPasuk] {
        let rows = try await database.query(
            "SELECT s.pasuk_id AS pasuk_id, v.value AS word "
                + "FROM tanah_pasuk_segment s "
                + "JOIN tanah_pasuk_segment_value v ON v.id = s.id "
                + "WHERE s.perek_id = ? AND s.segment_type = ? "
                + "ORDER BY s.pasuk_id, s.id",
            parameters: [.integer(Int64(perekID)), .text(segmentType)]
        )
        var wordsByPasuk: [Int: [String]] = [:]
        for row in rows {
            guard let pasuk = sqliteIntegerValue(row["pasuk_id"]),
                let word = sqliteStringValue(row["word"])
            else {
                continue
            }
            wordsByPasuk[pasuk, default: []].append(word)
        }
        return wordsByPasuk.keys.sorted().map { pasuk in
            PerekPasuk(number: pasuk, text: joinWords(wordsByPasuk[pasuk, default: []]))
        }
    }

    private func joinWords(_ words: [String]) -> String {
        words.reduce(into: "") { text, word in
            if !text.isEmpty, !text.hasSuffix("\u{05BE}") {
                text += " "
            }
            text += word
        }
    }

    func requiredDatabase() async throws -> SQLiteDatabase {
        if let database {
            return database
        }
        switch await openDatabase() {
        case .ready(let database, _):
            self.database = database
            return database
        case .unavailable(let reason, _):
            throw PerekCatalogServiceError.contentUnavailable(reason)
        }
    }

    private func loadSchedule(database: SQLiteDatabase) async throws -> PerekSchedule {
        let rows: [SQLiteRow]
        do {
            rows = try await database.query("SELECT perek_id, cycle, date, star_rise FROM tanah_perek_date")
        } catch {
            // Older/test databases can predate the schedule table. The catalog
            // remains readable; day resolution then falls back to perek 1.
            rows = []
        }
        let entries = rows.compactMap { row -> PerekScheduleEntry? in
            guard let perekID = sqliteIntegerValue(row["perek_id"]),
                let cycle = sqliteIntegerValue(row["cycle"]),
                let date = sqliteStringValue(row["date"])
            else {
                return nil
            }
            return PerekScheduleEntry(perekID: perekID, cycle: cycle, dateText: date)
        }
        return PerekSchedule(entries: entries)
    }

    private func latestStoredCycle(database: SQLiteDatabase) async throws -> Int {
        let rows = try await database.query("SELECT MAX(cycle) AS latest_cycle FROM tanah_perek_date")
        let latest = rows.first.flatMap { sqliteIntegerValue($0["latest_cycle"]) }
        return latest.map { max(1, $0) } ?? 1
    }

    private func loadEntries(database: SQLiteDatabase, displayCycle: Int) async throws -> [PerekCatalogEntry] {
        let rows = try await database.query(
            "SELECT p.id AS perek_id, "
                + "p.perek, "
                + "p.header, "
                + "CASE "
                + "  WHEN a.id IS NOT NULL THEN p.id - a.perek_from + 1 "
                + "  ELSE p.id - s.perek_id_from + 1 "
                + "END AS perek_in_context, "
                + "s.id AS sefer_id, "
                + "s.name AS sefer_name, "
                + "s.tanach_us_name AS sefer_tanach_us_name, "
                + "a.letter AS additional_letter, "
                + "a.tanach_us_name AS additional_tanach_us_name, "
                + "pd.date AS date, "
                + "pd.hebdate AS hebdate, "
                + "pd.star_rise AS tseit "
                + "FROM tanah_perek p "
                + "JOIN tanah_sefer s ON p.id BETWEEN s.perek_id_from AND s.perek_id_to "
                + "LEFT JOIN tanah_additional a ON a.sefer_id = s.id AND p.id BETWEEN a.perek_from AND a.perek_to "
                + "LEFT JOIN tanah_perek_date pd ON pd.perek_id = p.id AND pd.cycle = ? "
                + "ORDER BY p.id",
            parameters: [.integer(Int64(displayCycle))]
        )
        return rows.compactMap(catalogEntry(from:))
    }

    private func catalogEntry(from row: SQLiteRow) -> PerekCatalogEntry? {
        guard let perekID = sqliteIntegerValue(row["perek_id"]),
            let perekNumber = sqliteIntegerValue(row["perek_in_context"]),
            let seferID = sqliteIntegerValue(row["sefer_id"])
        else {
            return nil
        }
        let additionalLetter = sqliteStringValue(row["additional_letter"])
        let seferTanahUsName =
            sqliteStringValue(row["additional_tanach_us_name"])
            ?? firstTanahUsName(sqliteStringValue(row["sefer_tanach_us_name"]))
            ?? ""
        let hebrewDateText = sqliteStringValue(row["hebdate"])
        return PerekCatalogEntry(
            perekID: perekID,
            seferID: seferID,
            seferName: sqliteStringValue(row["sefer_name"]) ?? "",
            seferTanahUsName: seferTanahUsName,
            perekNumber: perekNumber,
            additional: PerekAdditionalLetterParser.parse(additionalLetter),
            header: sqliteStringValue(row["header"]) ?? "",
            date: formatDate(sqliteStringValue(row["date"])),
            hebrewDate: formatHebrewDate(hebrewDateText),
            hebrewDateNumeric: hebrewDateText.flatMap(Int.init) ?? 0,
            tseit: sqliteStringValue(row["tseit"]) ?? ""
        )
    }

    private func formatDate(_ date: String?) -> String {
        guard let date, date.count == 8 else {
            return date ?? ""
        }
        return "\(date.prefix(4))-\(date.dropFirst(4).prefix(2))-\(date.dropFirst(6).prefix(2))"
    }

    private func formatHebrewDate(_ date: String?) -> String {
        guard let date, let number = Int(date) else {
            return ""
        }
        return HebrewDateCalendar.formattedDate(number)
    }

    private func firstTanahUsName(_ value: String?) -> String? {
        guard let value else {
            return nil
        }
        guard value.contains("{"), let data = value.data(using: .utf8) else {
            return value
        }
        return (try? JSONDecoder().decode([String: String].self, from: data))?.values.sorted().first ?? value
    }
}

extension PerekCatalogService {
    private func passagePesukim(perekID: Int) async throws -> [PerekPasuk] {
        let pesukim = try await segmentedPesukim(perekID: perekID)
        let hasQri = pesukim.contains { $0.segments.contains { $0.type == .qri } }
        let displayType: TanahPasukSegmentType = hasQri ? .qri : .ktiv
        return pesukim.compactMap { pasuk in
            let words = pasuk.segments.enumerated().filter { $0.element.type == displayType }
            guard !words.isEmpty else {
                return nil
            }
            let display = PasukDisplayText(perekID: perekID) { mode in
                joinWords(
                    words.map { index, segment in
                        TaamimVariants.displayValue(
                            perekID: perekID, pasuk: pasuk.number, segmentIndex: index + 1,
                            canonical: segment.value, mode: mode
                        )
                    }
                )
            }
            return PerekPasuk(number: pasuk.number, display: display)
        }
    }

    func searchableVerses() async throws -> [(perekID: Int, verse: PerekPasuk)] {
        let database = try await requiredDatabase()
        let rows = try await database.query(
            """
            SELECT perek_id, pasuk_id, COALESCE(
                group_concat(CASE WHEN segment_type = 'qri' THEN value END, ' '),
                group_concat(CASE WHEN segment_type = 'ktiv' THEN value END, ' ')
            ) AS text
            FROM (
                SELECT s.perek_id, s.pasuk_id, s.segment_type, v.value
                FROM tanah_pasuk_segment s JOIN tanah_pasuk_segment_value v ON v.id = s.id
                WHERE s.segment_type IN ('qri', 'ktiv')
                ORDER BY s.id
            )
            GROUP BY perek_id, pasuk_id
            ORDER BY perek_id, pasuk_id
            """
        )
        return rows.compactMap { row in
            guard let perek = sqliteIntegerValue(row["perek_id"]),
                let number = sqliteIntegerValue(row["pasuk_id"]),
                let text = sqliteStringValue(row["text"])
            else { return nil }
            return (perek, PerekPasuk(number: number, text: text))
        }
    }
}
