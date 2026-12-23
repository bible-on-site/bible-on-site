import Foundation

public enum ContentDatabaseRejection: Equatable, Sendable {
    case schemaMismatch
    case contentFingerprintMismatch
}

public enum ContentDatabaseValidation: Equatable, Sendable {
    case valid(fingerprint: String?)
    case invalid(rejection: ContentDatabaseRejection, detail: String)
}

/// Host-testable schema and metadata verifier for bundled content databases.
public enum ContentDatabaseValidator {
    /// Validates the client-read schema surface and, when configured, that the
    /// content fingerprint metadata is a positive unix timestamp integer.
    /// SQLite failures propagate so callers can classify the file as unreadable.
    public static func validate(
        database: SQLiteDatabase,
        contract: BundledContentDatabaseContract
    ) async throws -> ContentDatabaseValidation {
        if let mismatch = try await schemaMismatch(database: database, contract: contract) {
            return mismatch
        }
        return try await fingerprintValidation(database: database, contract: contract)
    }

    private static func schemaMismatch(
        database: SQLiteDatabase,
        contract: BundledContentDatabaseContract
    ) async throws -> ContentDatabaseValidation? {
        let rows = try await database.query("SELECT name FROM sqlite_master WHERE type = 'table'")
        let existingTables = Set(rows.compactMap { textValue($0["name"]) })
        let missingTables = contract.tables.map(\.name)
            .filter { !existingTables.contains($0) }
            .sorted()
        var missingColumnsByTable = [String: Set<String>]()
        for table in contract.tables where existingTables.contains(table.name) {
            let columns = try await missingColumns(database: database, table: table)
            if !columns.isEmpty {
                missingColumnsByTable[table.name] = columns
            }
        }

        guard missingTables.isEmpty, missingColumnsByTable.isEmpty else {
            return .invalid(
                rejection: .schemaMismatch,
                detail: schemaDetail(missingTables: missingTables, missingColumns: missingColumnsByTable)
            )
        }
        return nil
    }

    private static func missingColumns(
        database: SQLiteDatabase,
        table: ContentTableContract
    ) async throws -> Set<String> {
        let rows = try await database.query("PRAGMA table_info(\(quotedIdentifier(table.name)))")
        let existingColumns = Set(rows.compactMap { textValue($0["name"]) })
        return table.columns.subtracting(existingColumns)
    }

    private static func fingerprintValidation(
        database: SQLiteDatabase,
        contract: BundledContentDatabaseContract
    ) async throws -> ContentDatabaseValidation {
        guard let fingerprintKey = contract.fingerprintMetadataKey else {
            return .valid(fingerprint: nil)
        }

        let rows = try await database.query(
            "SELECT value FROM _metadata WHERE key = ? LIMIT 1",
            parameters: [.text(fingerprintKey)]
        )
        let fingerprint = rows.first.flatMap { stringValue($0["value"]) }
        if let fingerprint,
            let value = Int64(fingerprint),
            value > 0
        {
            return .valid(fingerprint: fingerprint)
        }
        return .invalid(
            rejection: .contentFingerprintMismatch,
            detail: "metadata key '\(fingerprintKey)' must contain a positive integer"
        )
    }

    private static func schemaDetail(
        missingTables: [String],
        missingColumns: [String: Set<String>]
    ) -> String {
        var details = [String]()
        if !missingTables.isEmpty {
            details.append("missing tables: \(missingTables.joined(separator: ","))")
        }
        for table in missingColumns.keys.sorted() {
            let columns = missingColumns[table]?.sorted().joined(separator: ",") ?? ""
            details.append("\(table) missing columns: \(columns)")
        }
        return details.joined(separator: "; ")
    }

    private static func quotedIdentifier(_ identifier: String) -> String {
        "\"" + identifier.replacingOccurrences(of: "\"", with: "\"\"") + "\""
    }

    private static func textValue(_ value: SQLiteValue?) -> String? {
        guard case .text(let text) = value else {
            return nil
        }
        return text
    }

    private static func stringValue(_ value: SQLiteValue?) -> String? {
        switch value {
        case .text(let text):
            return text
        case .integer(let integer):
            return String(integer)
        default:
            return nil
        }
    }
}
