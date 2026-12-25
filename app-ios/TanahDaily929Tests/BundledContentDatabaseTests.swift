import Foundation
import TanahPlatform
import XCTest

final class BundledContentDatabaseTests: XCTestCase {
    func testBundledContentDatabaseValidatesTanahSchemaAndExposesQueries() async throws {
        let contract = BundledContentDatabaseContracts.tanahView
        let fixture = try AdoptionFixture(fileName: contract.fileName)
        try await fixture.writeSQLitePackage(statements: BundledSQLiteTestData.tanahSchemaStatements)

        let result = try await openContentDatabase(contract: contract, fixture: fixture)

        switch result {
        case .ready(let database, let fingerprint):
            XCTAssertNil(fingerprint)
            let rows = try await database.query("SELECT COUNT(*) AS count FROM tanah_perek")
            await database.close()
            XCTAssertEqual(rows.first?["count"], .integer(0))
        case .unavailable(let reason, let detail):
            XCTFail("Expected a ready Tanah database, got \(reason): \(detail)")
        }
    }

    func testBundledContentDatabaseValidatesCatalogFingerprintAndTypedRows() async throws {
        let contract = BundledContentDatabaseContracts.perushimCatalog
        let fixture = try AdoptionFixture(fileName: contract.fileName)
        try await fixture.writeSQLitePackage(
            statements: BundledSQLiteTestData.catalogSchemaStatements + [
                "INSERT INTO _metadata (key, value) VALUES ('build_timestamp', '1700000000')",
                "INSERT INTO perush (id, name, priority) VALUES (1, 'תרגום', 0), (2, 'רש\"י', 100)"
            ])

        let result = try await openContentDatabase(contract: contract, fixture: fixture)

        switch result {
        case .ready(let database, let fingerprint):
            XCTAssertEqual(fingerprint, "1700000000")
            let rows = try await database.query("SELECT name, priority FROM perush ORDER BY priority ASC")
            await database.close()
            XCTAssertEqual(rows.count, 2)
            XCTAssertEqual(rows[0]["name"], .text("תרגום"))
            XCTAssertEqual(rows[0]["priority"], .integer(0))
            XCTAssertEqual(rows[1]["name"], .text("רש\"י"))
            XCTAssertEqual(rows[1]["priority"], .integer(100))
        case .unavailable(let reason, let detail):
            XCTFail("Expected a ready catalog database, got \(reason): \(detail)")
        }
    }

    func testBundledContentDatabaseRejectsSchemaMismatchWithoutPartialUse() async throws {
        let contract = BundledContentDatabaseContracts.tanahView
        let fixture = try AdoptionFixture(fileName: contract.fileName)
        try await fixture.writeSQLitePackage(
            statements: BundledSQLiteTestData.tanahSchemaStatements.filter { !$0.contains("CREATE TABLE tanah_perek ") }
        )

        let result = try await openContentDatabase(contract: contract, fixture: fixture)

        XCTAssertEqual(
            result.unavailability?.reason,
            .schemaMismatch,
            "Expected a schema mismatch, got \(result.describeForTest)"
        )
        XCTAssertTrue(result.unavailability?.detail.contains("tanah_perek") == true)
    }

    func testBundledContentDatabaseRejectsPreSlugReadingUnitSchema() async throws {
        let contract = BundledContentDatabaseContracts.tanahView
        let fixture = try AdoptionFixture(fileName: contract.fileName)
        let legacyStatements = BundledSQLiteTestData.tanahSchemaStatements.map { statement in
            guard statement.hasPrefix("CREATE TABLE tanah_reading_unit ") else {
                return statement
            }
            return "CREATE TABLE tanah_reading_unit (division_id TEXT, unit_id INTEGER, sefer_id INTEGER, "
                + "unit_order INTEGER, heading TEXT, closing_break TEXT)"
        }
        try await fixture.writeSQLitePackage(statements: legacyStatements)

        let result = try await openContentDatabase(contract: contract, fixture: fixture)

        XCTAssertEqual(result.unavailability?.reason, .schemaMismatch)
        XCTAssertTrue(result.unavailability?.detail.contains("slug") == true)
    }

    func testBundledContentDatabaseRejectsMalformedCatalogBuildTimestamp() async throws {
        let contract = BundledContentDatabaseContracts.perushimCatalog
        let fixture = try AdoptionFixture(fileName: contract.fileName)
        try await fixture.writeSQLitePackage(
            statements: BundledSQLiteTestData.catalogSchemaStatements + [
                "INSERT INTO _metadata (key, value) VALUES ('build_timestamp', 'corrupt')"
            ])

        let result = try await openContentDatabase(contract: contract, fixture: fixture)

        XCTAssertEqual(result.unavailability?.reason, .contentFingerprintMismatch)
    }

    func testBundledContentDatabaseRejectsMissingCatalogBuildTimestamp() async throws {
        let contract = BundledContentDatabaseContracts.perushimCatalog
        let fixture = try AdoptionFixture(fileName: contract.fileName)
        try await fixture.writeSQLitePackage(statements: BundledSQLiteTestData.catalogSchemaStatements)

        let result = try await openContentDatabase(contract: contract, fixture: fixture)

        XCTAssertEqual(result.unavailability?.reason, .contentFingerprintMismatch)
    }

    func testBundledContentDatabaseDegradesMissingPackageAndCopyWithoutThrowing() async throws {
        let contract = BundledContentDatabaseContracts.tanahView
        let fixture = try AdoptionFixture(fileName: contract.fileName)
        fixture.markMissing()

        let result = try await openContentDatabase(contract: contract, fixture: fixture)

        XCTAssertEqual(result.unavailability?.reason, .packagedSourceUnavailable)
    }

    func testBundledContractsPinStableDiagnosticIdentities() {
        XCTAssertEqual(BundledContentDatabaseContracts.tanahView.diagnosticName, "tanah-view")
        XCTAssertEqual(BundledContentDatabaseContracts.perushimCatalog.diagnosticName, "perushim-catalog")
    }

    func testOpenReportsUnavailableContentOnceThroughTheDiagnosticsSeam() async throws {
        let contract = BundledContentDatabaseContracts.tanahView
        let fixture = try AdoptionFixture(fileName: contract.fileName)
        fixture.markMissing()
        let recorder = DiagnosticWriteRecorder()

        let result = try await openContentDatabase(
            contract: contract,
            fixture: fixture,
            diagnosticLogger: recorder.logger()
        )

        XCTAssertEqual(result.unavailability?.reason, .packagedSourceUnavailable)
        XCTAssertEqual(
            recorder.writes(),
            [
                "warning|TanahNative|content-database.open subject=tanah-view " + "detail=packaged_source_unavailable"
            ]
        )
    }

    func testBundledContentDatabaseRetainsReadableCopyWhenPackageReadFails() async throws {
        let contract = BundledContentDatabaseContracts.tanahView
        let fixture = try AdoptionFixture(fileName: contract.fileName)
        try await fixture.writeSQLitePackage(statements: BundledSQLiteTestData.tanahSchemaStatements)
        try FileManager.default.copyItem(
            at: fixture.packageURL.appendingPathComponent(fixture.fileName),
            to: fixture.destinationURL
        )
        try FileManager.default.removeItem(at: fixture.packageURL.appendingPathComponent(fixture.fileName))
        try FileManager.default.createDirectory(
            at: fixture.packageURL.appendingPathComponent(fixture.fileName),
            withIntermediateDirectories: true
        )

        let result = try await openContentDatabase(contract: contract, fixture: fixture)

        switch result {
        case .ready(let database, _):
            await database.close()
        case .unavailable(let reason, let detail):
            XCTFail("Expected the retained offline copy to open, got \(reason): \(detail)")
        }
    }

    func testBundledContentDatabaseRetainsValidCopyWhenPackagedUpdateIsCorrupt() async throws {
        let contract = BundledContentDatabaseContracts.tanahView
        let fixture = try AdoptionFixture(fileName: contract.fileName)
        try await fixture.writeSQLitePackage(statements: BundledSQLiteTestData.tanahSchemaStatements)

        let firstResult = try await openContentDatabase(contract: contract, fixture: fixture)
        guard case .ready(let firstDatabase, _) = firstResult else {
            XCTFail("Expected the valid initial package to open")
            return
        }
        await firstDatabase.close()

        let packagedURL = fixture.packageURL.appendingPathComponent(contract.fileName)
        try FileManager.default.removeItem(at: packagedURL)
        try fixture.writePackage(Data("corrupt".utf8))

        let updatedVersion = PackagedContentVersion(version: "5.1.94", build: "50100094")
        let secondResult = try await openContentDatabase(
            contract: contract,
            fixture: fixture,
            sourceVersion: updatedVersion
        )

        switch secondResult {
        case .ready(let database, _):
            await database.close()
        case .unavailable(let reason, let detail):
            XCTFail("Expected the valid offline copy to survive a corrupt update, got \(reason): \(detail)")
        }
    }

    func testBundledContentDatabaseDegradesCorruptOfflineCopyWithoutPackage() async throws {
        let contract = BundledContentDatabaseContracts.tanahView
        let fixture = try AdoptionFixture(fileName: contract.fileName)
        try fixture.writeDestination(Data("not sqlite".utf8))
        fixture.markMissing()

        let result = try await openContentDatabase(contract: contract, fixture: fixture)

        XCTAssertEqual(result.unavailability?.reason, .unreadableDatabase)
    }

    func testBundledContentDatabaseConnectionsRemainUsableAfterAnotherResultCloses() async throws {
        let contract = BundledContentDatabaseContracts.tanahView
        let fixture = try AdoptionFixture(fileName: contract.fileName)
        try await fixture.writeSQLitePackage(statements: BundledSQLiteTestData.tanahSchemaStatements)
        let contentDatabase = try BundledContentDatabase(
            contract: contract,
            applicationDataDirectory: fixture.applicationDataURL,
            resourceLocator: fixture.locator,
            sourceVersion: BundledSQLiteTestData.version
        )

        guard case .ready(let first, _) = await contentDatabase.open(),
            case .ready(let second, _) = await contentDatabase.open()
        else {
            XCTFail("Expected two ready database connections")
            return
        }
        await first.close()

        let rows = try await second.query("SELECT COUNT(*) AS count FROM tanah_perek")
        await second.close()

        XCTAssertFalse(first === second)
        XCTAssertEqual(rows.first?["count"], .integer(0))
    }

    func testBundledContentDatabaseRepairsCorruptWorkingCopyBeforeOpening() async throws {
        let contract = BundledContentDatabaseContracts.tanahView
        let fixture = try AdoptionFixture(fileName: contract.fileName)
        try await fixture.writeSQLitePackage(statements: BundledSQLiteTestData.tanahSchemaStatements)
        try fixture.writeDestination(Data("corrupt".utf8))

        let result = try await openContentDatabase(contract: contract, fixture: fixture)

        switch result {
        case .ready(let database, _):
            await database.close()
        case .unavailable(let reason, let detail):
            XCTFail("Expected the corrupt copy to be repaired, got \(reason): \(detail)")
        }
    }

    private func openContentDatabase(
        contract: BundledContentDatabaseContract,
        fixture: AdoptionFixture,
        sourceVersion: PackagedContentVersion = BundledSQLiteTestData.version,
        diagnosticLogger: DiagnosticLogger = .noOp
    ) async throws -> ContentDatabaseOpenResult {
        let contentDatabase = try BundledContentDatabase(
            contract: contract,
            applicationDataDirectory: fixture.applicationDataURL,
            resourceLocator: fixture.locator,
            sourceVersion: sourceVersion,
            diagnosticLogger: diagnosticLogger
        )
        return await contentDatabase.open()
    }

}

extension ContentDatabaseOpenResult {
    fileprivate var unavailability: (reason: ContentDatabaseUnavailableReason, detail: String)? {
        guard case .unavailable(let reason, let detail) = self else {
            return nil
        }
        return (reason, detail)
    }

    fileprivate var describeForTest: String {
        switch self {
        case .ready:
            return "ready"
        case .unavailable(let reason, let detail):
            return "\(reason): \(detail)"
        }
    }
}
