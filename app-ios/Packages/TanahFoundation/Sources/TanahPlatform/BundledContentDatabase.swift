import Foundation

public enum ContentDatabaseUnavailableReason: Equatable, Sendable {
    case packagedSourceUnavailable
    case unreadableDatabase
    case schemaMismatch
    case contentFingerprintMismatch
}

private struct PackagedContentValidationError: Error, LocalizedError {
    let reason: ContentDatabaseUnavailableReason
    let detail: String

    var errorDescription: String? {
        detail
    }
}

public enum ContentDatabaseOpenResult: Sendable {
    case ready(database: SQLiteDatabase, fingerprint: String?)
    case unavailable(reason: ContentDatabaseUnavailableReason, detail: String)
}

/// Orchestrates the bundled SQLite contract: refresh the working copy from
/// packaged bytes, retain an existing copy for offline use when refresh cannot
/// use the package, validate schema/fingerprint shape before trust, and expose
/// crash-free open results to feature code.
public actor BundledContentDatabase {
    private let contract: BundledContentDatabaseContract
    private let bundledDatabase: BundledSQLiteDatabase
    private let diagnosticLogger: DiagnosticLogger

    public init(
        contract: BundledContentDatabaseContract,
        applicationDataDirectory: URL,
        resourceLocator: any PackagedResourceLocating,
        sourceVersion: PackagedContentVersion?,
        diagnosticLogger: DiagnosticLogger = .noOp
    ) throws {
        self.contract = contract
        self.diagnosticLogger = diagnosticLogger
        bundledDatabase = try BundledSQLiteDatabase(
            fileName: contract.fileName,
            applicationDataDirectory: applicationDataDirectory,
            resourceLocator: resourceLocator,
            sourceVersion: sourceVersion,
            packagedContentValidator: { packagedURL in
                try await BundledContentDatabase.validatePackagedDatabase(at: packagedURL, contract: contract)
            }
        )
    }

    /// Opens the validated database, degrading missing, corrupt, or mismatched
    /// input into a typed result instead of throwing through feature startup.
    /// Each ready result owns an independent read-only connection.
    public func open() async -> ContentDatabaseOpenResult {
        let result = await openValidated()
        reportIfUnavailable(result)
        return result
    }

    private func openValidated() async -> ContentDatabaseOpenResult {
        let databaseURL: URL
        do {
            databaseURL = try await bundledDatabase.refresh()
        } catch let error as PackagedContentValidationError {
            return .unavailable(reason: error.reason, detail: error.detail)
        } catch {
            return unavailable(
                .packagedSourceUnavailable,
                "packaged source unavailable and no offline copy exists",
                error: error
            )
        }

        let database: SQLiteDatabase
        do {
            database = try SQLiteDatabase(path: databaseURL, mode: .readOnly)
        } catch {
            return unavailable(.unreadableDatabase, "database open failed", error: error)
        }
        return await validateOpened(database)
    }

    private func reportIfUnavailable(_ result: ContentDatabaseOpenResult) {
        guard case .unavailable(let reason, _) = result else {
            return
        }
        // The contract initializer validates diagnosticName; diagnosticDetail
        // is a fixed machine-token mapping.
        diagnosticLogger.log(
            event: DiagnosticEvent(
                severity: .warning,
                component: "content-database",
                action: "open",
                detail: reason.diagnosticDetail,
                subject: contract.diagnosticName,
                errorType: nil
            ))
    }

    private static func validatePackagedDatabase(
        at url: URL,
        contract: BundledContentDatabaseContract
    ) async throws {
        let database: SQLiteDatabase
        do {
            database = try SQLiteDatabase(path: url, mode: .readOnly)
        } catch {
            throw PackagedContentValidationError(
                reason: .unreadableDatabase,
                detail: "database open failed: \(error.localizedDescription)"
            )
        }

        let validation: ContentDatabaseValidation
        do {
            validation = try await ContentDatabaseValidator.validate(database: database, contract: contract)
        } catch {
            await database.close()
            throw PackagedContentValidationError(
                reason: .unreadableDatabase,
                detail: "database schema probe failed: \(error.localizedDescription)"
            )
        }
        await database.close()

        guard case .invalid(let rejection, let detail) = validation else {
            return
        }
        throw PackagedContentValidationError(
            reason: rejection == .schemaMismatch ? .schemaMismatch : .contentFingerprintMismatch,
            detail: detail
        )
    }

    private func validateOpened(_ database: SQLiteDatabase) async -> ContentDatabaseOpenResult {
        let validation: ContentDatabaseValidation
        do {
            validation = try await ContentDatabaseValidator.validate(database: database, contract: contract)
        } catch {
            await database.close()
            return unavailable(.unreadableDatabase, "database schema probe failed", error: error)
        }

        switch validation {
        case .valid(let fingerprint):
            return .ready(database: database, fingerprint: fingerprint)
        case .invalid(let rejection, let detail):
            await database.close()
            let reason: ContentDatabaseUnavailableReason =
                rejection == .schemaMismatch
                ? .schemaMismatch
                : .contentFingerprintMismatch
            return .unavailable(reason: reason, detail: detail)
        }
    }

    private func unavailable(
        _ reason: ContentDatabaseUnavailableReason,
        _ detail: String,
        error: Error
    ) -> ContentDatabaseOpenResult {
        .unavailable(reason: reason, detail: "\(detail): \(error.localizedDescription)")
    }
}

extension ContentDatabaseUnavailableReason {
    fileprivate var diagnosticDetail: String {
        switch self {
        case .packagedSourceUnavailable:
            return "packaged_source_unavailable"
        case .unreadableDatabase:
            return "unreadable_database"
        case .schemaMismatch:
            return "schema_mismatch"
        case .contentFingerprintMismatch:
            return "content_fingerprint_mismatch"
        }
    }
}
