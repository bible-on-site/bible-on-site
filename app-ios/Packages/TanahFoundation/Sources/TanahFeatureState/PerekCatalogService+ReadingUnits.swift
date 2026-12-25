import Foundation
import TanahPlatform

private struct AuxiliaryReadingKey: Hashable {
    let ordinal: Int
    let id: String
    let label: String
}

private struct ReadingRangeRow {
    let rangeIndex: Int
    let auxiliaryOrdinal: Int?
    let auxiliaryID: String?
    let auxiliaryLabel: String?
    let range: ScriptureRange

    var isPrimary: Bool {
        auxiliaryOrdinal == nil && auxiliaryID == nil && auxiliaryLabel == nil
    }

    var auxiliaryKey: AuxiliaryReadingKey? {
        guard let auxiliaryOrdinal,
            let auxiliaryID,
            let auxiliaryLabel
        else {
            return nil
        }
        return AuxiliaryReadingKey(ordinal: auxiliaryOrdinal, id: auxiliaryID, label: auxiliaryLabel)
    }
}

private struct ReadingUnitRangeParts {
    let primaryRanges: [ScriptureRange]
    let auxiliaryReadings: [AuxiliaryReading]
}

extension PerekCatalogService {
    /// Loads a bundled alternative reading division with primary ranges first
    /// and auxiliary variants in their source-table order. Unit IDs are scoped
    /// to the division, so callers must carry the reader kind alongside them.
    public func readingDivisionCatalog(divisionID: ReadingDivisionID) async throws -> ReadingDivisionCatalog {
        let database = try await requiredDatabase()
        let unitRows = try await database.query(
            """
            SELECT u.unit_id AS unit_id,
                u.slug AS slug,
                u.sefer_id AS sefer_id,
                u.unit_order AS unit_order,
                u.heading AS heading,
                u.closing_break AS closing_break,
                s.name AS sefer_name
            FROM tanah_reading_unit u
            JOIN tanah_sefer s ON s.id = u.sefer_id
            WHERE u.division_id = ?
            ORDER BY u.unit_id
            """,
            parameters: [.text(divisionID.rawValue)]
        )
        let rangeRows = try await database.query(
            """
            SELECT unit_id,
                range_index,
                auxiliary_ordinal,
                auxiliary_id,
                auxiliary_label,
                start_perek_id,
                start_pasuk,
                start_segment_index,
                end_perek_id,
                end_pasuk,
                end_segment_index
            FROM tanah_reading_unit_range
            WHERE division_id = ?
            ORDER BY unit_id,
                CASE WHEN auxiliary_ordinal IS NULL THEN -1 ELSE auxiliary_ordinal END,
                auxiliary_id,
                range_index
            """,
            parameters: [.text(divisionID.rawValue)]
        )
        let rangesByUnit = readingRangeRowsByUnit(rangeRows)
        let units = unitRows.compactMap { row in
            readingUnit(
                from: row,
                rangeRows: rangesByUnit[sqliteIntegerValue(row["unit_id"]) ?? -1] ?? [],
                divisionID: divisionID
            )
        }
        return ReadingDivisionCatalog(divisionID: divisionID, units: units)
    }

    private func readingRangeRowsByUnit(_ rows: [SQLiteRow]) -> [Int: [ReadingRangeRow]] {
        var grouped: [Int: [ReadingRangeRow]] = [:]
        for row in rows {
            guard let unitID = sqliteIntegerValue(row["unit_id"]),
                let rangeIndex = sqliteIntegerValue(row["range_index"]),
                let range = scriptureRange(from: row),
                range.isValidCanonicalRange
            else {
                continue
            }
            grouped[unitID, default: []].append(
                ReadingRangeRow(
                    rangeIndex: rangeIndex,
                    auxiliaryOrdinal: sqliteIntegerValue(row["auxiliary_ordinal"]),
                    auxiliaryID: sqliteStringValue(row["auxiliary_id"]),
                    auxiliaryLabel: sqliteStringValue(row["auxiliary_label"]),
                    range: range
                )
            )
        }
        return grouped
    }

    private func scriptureRange(from row: SQLiteRow) -> ScriptureRange? {
        guard let startPerekID = sqliteIntegerValue(row["start_perek_id"]),
            let startPasuk = sqliteIntegerValue(row["start_pasuk"]),
            let endPerekID = sqliteIntegerValue(row["end_perek_id"]),
            let endPasuk = sqliteIntegerValue(row["end_pasuk"])
        else {
            return nil
        }
        return ScriptureRange(
            start: ScriptureCoordinate(
                perekID: startPerekID,
                pasuk: startPasuk,
                segmentIndex: sqliteIntegerValue(row["start_segment_index"])
            ),
            end: ScriptureCoordinate(
                perekID: endPerekID,
                pasuk: endPasuk,
                segmentIndex: sqliteIntegerValue(row["end_segment_index"])
            )
        )
    }

    private func readingUnit(
        from row: SQLiteRow,
        rangeRows: [ReadingRangeRow],
        divisionID: ReadingDivisionID
    ) -> ReadingUnit? {
        guard let unitID = sqliteIntegerValue(row["unit_id"]),
            let slug = sqliteStringValue(row["slug"]),
            let seferID = sqliteIntegerValue(row["sefer_id"]),
            let order = sqliteIntegerValue(row["unit_order"]),
            let heading = sqliteStringValue(row["heading"]),
            !slug.isEmpty,
            !heading.isEmpty,
            divisionID != .masora || slug == String(unitID)
        else {
            return nil
        }
        let parts = readingParts(from: rangeRows)
        guard !parts.primaryRanges.isEmpty else {
            return nil
        }
        return ReadingUnit(
            unitID: unitID,
            slug: slug,
            seferID: seferID,
            seferName: sqliteStringValue(row["sefer_name"]) ?? "",
            order: order,
            heading: heading,
            closingBreak: sqliteStringValue(row["closing_break"]).flatMap(ReadingClosingBreak.init(rawValue:)),
            ranges: parts.primaryRanges,
            auxiliaryReadings: parts.auxiliaryReadings
        )
    }

    private func readingParts(from rows: [ReadingRangeRow]) -> ReadingUnitRangeParts {
        let primaryRanges = rows.filter(\.isPrimary)
            .sorted { $0.rangeIndex < $1.rangeIndex }
            .map(\.range)
        var rowsByKey: [AuxiliaryReadingKey: [ReadingRangeRow]] = [:]
        for row in rows where !row.isPrimary {
            guard let key = row.auxiliaryKey else {
                continue
            }
            rowsByKey[key, default: []].append(row)
        }
        let auxiliaryReadings = rowsByKey.keys.sorted { first, second in
            if first.ordinal == second.ordinal {
                return first.id < second.id
            }
            return first.ordinal < second.ordinal
        }.map { key in
            AuxiliaryReading(
                ordinal: key.ordinal,
                id: key.id,
                label: key.label,
                ranges: (rowsByKey[key] ?? [])
                    .sorted { $0.rangeIndex < $1.rangeIndex }
                    .map(\.range)
            )
        }
        return ReadingUnitRangeParts(primaryRanges: primaryRanges, auxiliaryReadings: auxiliaryReadings)
    }
}
