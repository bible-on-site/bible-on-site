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

private struct AliyahBaseRow {
    let unitID: Int
    let position: Int
    let heading: String
    let key: AliyahLayer.Key
    let schemeLabel: String
    let isJoined: Bool
    let applicability: String?
    let boundary: AliyahBoundary

    init?(_ row: SQLiteRow) {
        guard let unitID = sqliteIntegerValue(row["unit_id"]),
            let position = sqliteIntegerValue(row["unit_position"]),
            let heading = sqliteStringValue(row["heading"]),
            let key = aliyahLayerKey(row),
            let schemeLabel = sqliteStringValue(row["scheme_label"]),
            let label = sqliteStringValue(row["label"]),
            let role = sqliteStringValue(row["role"]),
            let ordinal = sqliteIntegerValue(row["ordinal"]),
            let start = aliyahStart(row)
        else { return nil }
        self.unitID = unitID
        self.position = position
        self.heading = heading
        self.key = key
        self.schemeLabel = schemeLabel
        self.isJoined = sqliteStringValue(row["kind"]) == "joined"
        self.applicability = sqliteStringValue(row["applicability"])
        self.boundary = AliyahBoundary(ordinal: ordinal, role: role, label: label, start: start)
    }

    func layer(boundaries: [AliyahBoundary], joinedLabel: String?, customID: String? = nil) -> AliyahLayer {
        AliyahLayer(
            readingID: key.readingID, schemeID: key.schemeID, schemeLabel: schemeLabel,
            joinedReadingLabel: joinedLabel, applicability: applicability, customID: customID, boundaries: boundaries
        )
    }
}

private struct AliyahAlternativeRow {
    let key: AliyahLayer.Key
    let customID: String
    let ordinal: Int
    let start: ScriptureCoordinate

    init?(_ row: SQLiteRow) {
        guard let key = aliyahLayerKey(row), let ordinal = sqliteIntegerValue(row["ordinal"]),
            let start = aliyahStart(row)
        else { return nil }
        self.key = key
        self.customID = sqliteStringValue(row["custom"]) ?? "alt-\(sqliteStringValue(row["source"]) ?? "recorded")"
        self.ordinal = ordinal
        self.start = start
    }
}

private func aliyahLayerKey(_ row: SQLiteRow) -> AliyahLayer.Key? {
    guard let readingID = sqliteStringValue(row["reading_id"]), let schemeID = sqliteStringValue(row["scheme_id"])
    else { return nil }
    return AliyahLayer.Key(readingID: readingID, schemeID: schemeID)
}

private func aliyahStart(_ row: SQLiteRow) -> ScriptureCoordinate? {
    guard let perekID = sqliteIntegerValue(row["start_perek_id"]), let pasuk = sqliteIntegerValue(row["start_pasuk"]),
        (1...929).contains(perekID), pasuk > 0
    else { return nil }
    return ScriptureCoordinate(perekID: perekID, pasuk: pasuk)
}

extension PerekCatalogService {
    /// Loads a bundled alternative reading division with primary ranges first
    /// and auxiliary variants in their source-table order. Unit IDs are scoped
    /// to the division, so callers must carry the reader kind alongside them.
    public func readingDivisionCatalog(divisionID: ReadingDivisionID) async throws -> ReadingDivisionCatalog {
        if let cached = divisionCatalogs[divisionID] {
            return cached
        }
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
        let rangeRows = try await rangeRows(in: database, divisionID: divisionID)
        let rangesByUnit = readingRangeRowsByUnit(rangeRows)
        let layersByUnit = divisionID == .parasha ? try await aliyahLayersByUnit(database) : [:]
        let units = unitRows.compactMap { row in
            let unitID = sqliteIntegerValue(row["unit_id"]) ?? -1
            return readingUnit(
                from: row,
                rangeRows: rangesByUnit[unitID] ?? [],
                aliyahLayers: layersByUnit[unitID] ?? [],
                divisionID: divisionID
            )
        }
        let catalog = ReadingDivisionCatalog(divisionID: divisionID, units: units)
        divisionCatalogs[divisionID] = catalog
        return catalog
    }

    private func rangeRows(in database: SQLiteDatabase, divisionID: ReadingDivisionID) async throws -> [SQLiteRow] {
        try await database.query(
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
    }

    private func aliyahLayersByUnit(_ database: SQLiteDatabase) async throws -> [Int: [AliyahLayer]] {
        let tables = try await database.query(
            """
            SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (
                'tanah_parasha_reading_unit', 'tanah_parasha_reading', 'tanah_parasha_aliyah',
                'tanah_parasha_aliyah_scheme', 'tanah_parasha_aliyah_alternative'
            )
            """
        )
        guard tables.count == 5 else { return [:] }
        let rows = try await database.query(
            """
            SELECT ru.unit_id, ru.unit_position, u.heading, r.id AS reading_id, r.kind, r.applicability,
                a.scheme_id, s.label AS scheme_label, a.ordinal, a.role, a.label, a.start_perek_id, a.start_pasuk
            FROM tanah_parasha_reading_unit ru
            JOIN tanah_parasha_reading r ON r.id = ru.reading_id
            JOIN tanah_reading_unit u ON u.division_id = ru.division_id AND u.unit_id = ru.unit_id
            JOIN tanah_parasha_aliyah a ON a.reading_id = r.id
            JOIN tanah_parasha_aliyah_scheme s ON s.id = a.scheme_id
            WHERE ru.division_id = 'parasha'
            ORDER BY ru.unit_id, r.rowid, s.scheme_order, a.ordinal
            """
        ).compactMap(AliyahBaseRow.init)
        let alternatives = try await database.query(
            """
            SELECT reading_id, scheme_id, ordinal, custom, source, start_perek_id, start_pasuk
            FROM tanah_parasha_aliyah_alternative
            ORDER BY reading_id, scheme_id, ordinal, alternative
            """
        ).compactMap(AliyahAlternativeRow.init)

        let alternativesByLayer = Dictionary(grouping: alternatives, by: \.key)
        let joinedLabels = joinedReadingLabels(rows)
        return Dictionary(grouping: rows, by: \.unitID).mapValues { unitRows in
            let rowsByLayer = Dictionary(grouping: unitRows, by: \.key)
            var seen = Set<AliyahLayer.Key>()
            return unitRows.filter { seen.insert($0.key).inserted }.flatMap { row in
                let boundaries = rowsByLayer[row.key, default: []].map(\.boundary)
                let joinedLabel = joinedLabels[row.key.readingID]
                return [row.layer(boundaries: boundaries, joinedLabel: joinedLabel)]
                    + aliyahAlternatives(
                        base: row, boundaries: boundaries, joinedLabel: joinedLabel,
                        alternatives: alternativesByLayer[row.key, default: []]
                    )
            }
        }
    }

    private func joinedReadingLabels(_ rows: [AliyahBaseRow]) -> [String: String] {
        Dictionary(grouping: rows.filter(\.isJoined), by: \.key.readingID).mapValues { members in
            var positions = Set<Int>()
            return members.sorted { $0.position < $1.position }
                .filter { positions.insert($0.position).inserted }
                .map(\.heading)
                .joined(separator: "-")
        }
    }

    private func aliyahAlternatives(
        base: AliyahBaseRow, boundaries: [AliyahBoundary], joinedLabel: String?, alternatives: [AliyahAlternativeRow]
    ) -> [AliyahLayer] {
        let byCustom = Dictionary(grouping: alternatives, by: \.customID)
        var seen = Set<String>()
        return alternatives.filter { seen.insert($0.customID).inserted }.compactMap { alternative in
            let replacements = Dictionary(
                byCustom[alternative.customID, default: []].map { ($0.ordinal, $0.start) },
                uniquingKeysWith: { first, _ in first }
            )
            let updated = boundaries.map { boundary in
                AliyahBoundary(
                    ordinal: boundary.ordinal, role: boundary.role, label: boundary.label,
                    start: replacements[boundary.ordinal] ?? boundary.start
                )
            }
            guard updated != boundaries else { return nil }
            return base.layer(boundaries: updated, joinedLabel: joinedLabel, customID: alternative.customID)
        }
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
        aliyahLayers: [AliyahLayer],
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
            auxiliaryReadings: parts.auxiliaryReadings,
            aliyahLayers: aliyahLayers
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
