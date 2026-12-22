import Foundation

/// Required shape of one client-visible SQLite table. Extra generated columns
/// are allowed; the columns listed here are the portable reading contract.
public struct ContentTableContract: Equatable, Sendable {
    public let name: String
    public let columns: Set<String>

    public init(name: String, columns: Set<String>) {
        precondition(Self.isValidIdentifier(name), "Invalid SQLite table name: \(name)")
        precondition(!columns.isEmpty, "Table \(name) must require at least one column")
        for column in columns {
            precondition(Self.isValidIdentifier(column), "Invalid SQLite column name: \(column)")
        }
        self.name = name
        self.columns = columns
    }

    private static func isValidIdentifier(_ identifier: String) -> Bool {
        guard let first = identifier.first,
              first.isASCII,
              first.isLetter || first == "_" else {
            return false
        }
        return identifier.allSatisfy { character in
            character.isASCII && (character.isLetter || character.isNumber || character == "_")
        }
    }
}

/// Versioned file and schema surface of one bundled content database.
public struct BundledContentDatabaseContract: Equatable, Sendable {
    public let fileName: String
    public let diagnosticName: String
    public let tables: [ContentTableContract]
    public let fingerprintMetadataKey: String?

    public init(
        fileName: String,
        diagnosticName: String,
        tables: [ContentTableContract],
        fingerprintMetadataKey: String? = nil
    ) {
        precondition(Self.isValidFileName(fileName), "Invalid database file name: \(fileName)")
        precondition(
            DiagnosticEvent.isMachineToken(diagnosticName),
            "Database diagnostic name must be a machine token"
        )
        precondition(!tables.isEmpty, "Database contract must contain tables")
        precondition(Set(tables.map(\.name)).count == tables.count, "Database contract table names must be unique")
        if fingerprintMetadataKey != nil {
            let metadata = tables.first { $0.name == "_metadata" }
            precondition(
                metadata?.columns.isSuperset(of: ["key", "value"]) == true,
                "A fingerprinted database contract must include the _metadata shape"
            )
        }
        self.fileName = fileName
        self.diagnosticName = diagnosticName
        self.tables = tables
        self.fingerprintMetadataKey = fingerprintMetadataKey
    }

    static func isValidFileName(_ fileName: String) -> Bool {
        !fileName.isEmpty &&
            fileName != "." &&
            fileName != ".." &&
            !fileName.contains("/") &&
            !fileName.contains("\\") &&
            !fileName.contains("\0")
    }
}

/// Exact client-visible schema surfaces for the bundled content databases.
public enum BundledContentDatabaseContracts {
    public static let tanahViewFileName = "sefaria-dump-5784-sivan-4.tanah_view.sqlite"
    public static let perushimCatalogFileName = "sefaria-dump-5784-sivan-4.perushim_catalog.sqlite"

    public static let tanahView = BundledContentDatabaseContract(
        fileName: tanahViewFileName,
        diagnosticName: "tanah-view",
        tables: [
            table("tanah_sefer", "id", "name", "tanach_us_name", "perek_id_from", "perek_id_to"),
            table("tanah_perek", "id", "perek", "header"),
            table(
                "tanah_additional",
                "id", "sefer_id", "perek_from", "perek_to", "letter", "tanach_us_name"
            ),
            table("tanah_pasuk_segment", "id", "perek_id", "pasuk_id", "segment_type"),
            table("tanah_pasuk_segment_value", "id", "value"),
            table("tanah_pasuk_segment_qri_ktiv_offset", "id", "qri_ktiv_offset"),
            table("tanah_perek_date", "perek_id", "cycle", "date", "hebdate", "star_rise"),
            table(
                "tanah_reading_unit",
                "division_id", "unit_id", "slug", "sefer_id", "unit_order", "heading", "closing_break"
            ),
            table(
                "tanah_reading_unit_range",
                "division_id", "unit_id", "range_index", "auxiliary_ordinal", "auxiliary_id",
                "auxiliary_label", "start_perek_id", "start_pasuk", "start_segment_index",
                "end_perek_id", "end_pasuk", "end_segment_index"
            ),
            table(
                "tanah_perek_metric",
                "perek_id", "word_count", "estimated_seconds", "words_per_minute",
                "calc_version", "source_hash"
            ),
            table(
                "tanah_perek_pasuk_metric",
                "perek_id", "pasuk", "word_count", "cumulative_words", "calc_version"
            )
        ]
    )

    public static let perushimCatalog = BundledContentDatabaseContract(
        fileName: perushimCatalogFileName,
        diagnosticName: "perushim-catalog",
        tables: [
            ContentTableContract(name: "_metadata", columns: ["key", "value"]),
            table("perush", "id", "name", "priority")
        ],
        fingerprintMetadataKey: "build_timestamp"
    )

    private static func table(_ name: String, _ columns: String...) -> ContentTableContract {
        ContentTableContract(name: name, columns: Set(columns))
    }
}
