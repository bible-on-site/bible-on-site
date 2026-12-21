import Foundation
import TanahFoundation
import XCTest

private final class CountingResourceLocator: PackagedResourceLocating, @unchecked Sendable {
    private let rootURL: URL
    private let lock = NSLock()
    private var resolutionCounts = [String: Int]()
    private var missing = false

    init(rootURL: URL) {
        self.rootURL = rootURL
    }

    func resourceURL(fileName: String) -> URL? {
        lock.lock()
        resolutionCounts[fileName, default: 0] += 1
        let isMissing = missing
        lock.unlock()

        let url = rootURL.appendingPathComponent(fileName, isDirectory: false)
        guard !isMissing, FileManager.default.fileExists(atPath: url.path) else {
            return nil
        }
        return url
    }

    func resolutionCount(fileName: String) -> Int {
        lock.lock()
        defer {
            lock.unlock()
        }
        return resolutionCounts[fileName] ?? 0
    }

    func markMissing() {
        lock.lock()
        missing = true
        lock.unlock()
    }
}

private final class TemporaryDirectory {
    let url: URL

    init() throws {
        url = URL(fileURLWithPath: NSTemporaryDirectory())
            .appendingPathComponent("TanahDaily929Tests", isDirectory: true)
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    }

    deinit {
        try? FileManager.default.removeItem(at: url)
    }
}

final class BundledSQLiteDatabaseTests: XCTestCase {
    private static let fileName = "packaged.sqlite"
    private static let version = PackagedContentVersion(version: "5.1.93", build: "50100093")
    private static let olderVersion = PackagedContentVersion(version: "5.1.92", build: "50100092")

    func testFreshCopyCopiesPackageAndWritesVersionMarker() async throws {
        let fixture = try AdoptionFixture()
        try fixture.writePackage(Data("bundled".utf8))

        _ = try await fixture.database().refresh()

        XCTAssertEqual(try fixture.destinationData(), Data("bundled".utf8))
        XCTAssertEqual(try fixture.markerText(), try fixture.expectedMarker(version: Self.version))
    }

    func testMarkerMatchSkipsPackageResolutionEntirely() async throws {
        let fixture = try AdoptionFixture()
        try fixture.writePackage(Data("bundled".utf8))
        let database = try fixture.database()

        _ = try await database.refresh()
        _ = try await database.refresh()

        XCTAssertEqual(fixture.resolutionCount, 1)
    }

    func testConcurrentRefreshesShareOnePackageRead() async throws {
        let fixture = try AdoptionFixture()
        try fixture.writePackage(Data("bundled".utf8))
        let database = try fixture.database()

        async let first = database.refresh()
        async let second = database.refresh()
        _ = try await (first, second)

        XCTAssertEqual(fixture.resolutionCount, 1)
        XCTAssertTrue(fixture.markerExists)
    }

    func testOlderVersionMarkerReverifiesHashAndRestamps() async throws {
        let fixture = try AdoptionFixture()
        let payload = Data("bundled".utf8)
        try fixture.writePackage(payload)
        try fixture.writeDestination(payload)
        try fixture.writeMarkerForCurrentDestination(version: Self.olderVersion)

        _ = try await fixture.database().refresh()

        XCTAssertEqual(try fixture.destinationData(), payload)
        XCTAssertEqual(try fixture.markerText(), try fixture.expectedMarker(version: Self.version))
    }

    func testOlderVersionMarkerWithChangedPackageRecopies() async throws {
        let fixture = try AdoptionFixture()
        try fixture.writePackage(Data("updated".utf8))
        try fixture.writeDestination(Data("outdated".utf8))
        try fixture.writeMarkerForCurrentDestination(version: Self.olderVersion)

        _ = try await fixture.database().refresh()

        XCTAssertEqual(try fixture.destinationData(), Data("updated".utf8))
        XCTAssertEqual(fixture.resolutionCount, 1)
    }

    func testCurrentMarkerButTouchedCorruptCopyRepairsFromPackage() async throws {
        let fixture = try AdoptionFixture()
        let payload = Data("bundled".utf8)
        try fixture.writePackage(payload)
        try fixture.writeDestination(payload)
        try fixture.writeMarkerForCurrentDestination(version: Self.version)
        try fixture.writeDestination(Data("BUNDLED".utf8))
        try fixture.touchDestination(adding: 1)

        _ = try await fixture.database().refresh()

        XCTAssertEqual(try fixture.destinationData(), payload)
    }

    func testCurrentMarkerButTruncatedCopyRepairsFromPackage() async throws {
        let fixture = try AdoptionFixture()
        let payload = Data("bundled".utf8)
        try fixture.writePackage(payload)
        try fixture.writeDestination(payload.prefix(3))
        let expectedLength = Int64(payload.count)
        let attributes = try FileManager.default.attributesOfItem(atPath: fixture.destinationURL.path)
        let modificationDate = try XCTUnwrap(attributes[.modificationDate] as? Date)
        let ticks = Int64((modificationDate.timeIntervalSince1970 + 62_135_596_800) * 10_000_000)
        try Data("\(Self.version.sourceIdentifier):\(expectedLength):\(ticks)".utf8).write(to: fixture.markerURL)

        _ = try await fixture.database().refresh()

        XCTAssertEqual(try fixture.destinationData(), payload)
    }

    func testMalformedMarkerFallsBackToHashVerifyAndRewrites() async throws {
        let fixture = try AdoptionFixture()
        let payload = Data("bundled".utf8)
        try fixture.writePackage(payload)
        try fixture.writeDestination(payload)
        try Data("not-a-version-marker".utf8).write(to: fixture.markerURL)

        _ = try await fixture.database().refresh()

        XCTAssertEqual(try fixture.destinationData(), payload)
        XCTAssertEqual(try fixture.markerText(), try fixture.expectedMarker(version: Self.version))
        XCTAssertEqual(fixture.resolutionCount, 1)
    }

    func testUnmarkedIdenticalCopyVerifiesHashThenSkipsNextTime() async throws {
        let fixture = try AdoptionFixture()
        let payload = Data("bundled".utf8)
        try fixture.writePackage(payload)
        try fixture.writeDestination(payload)
        let database = try fixture.database()

        _ = try await database.refresh()
        _ = try await database.refresh()

        XCTAssertTrue(fixture.markerExists)
        XCTAssertEqual(fixture.resolutionCount, 1)
    }

    func testMarkerWriteFailureStillCompletesRefresh() async throws {
        let fixture = try AdoptionFixture()
        try fixture.writePackage(Data("bundled".utf8))
        try FileManager.default.createDirectory(at: fixture.markerURL, withIntermediateDirectories: true)

        _ = try await fixture.database().refresh()

        XCTAssertEqual(try fixture.destinationData(), Data("bundled".utf8))
    }

    func testMissingPackageWithExistingCopyRetainsCopyWithoutMarking() async throws {
        let fixture = try AdoptionFixture()
        try fixture.writeDestination(Data("offline".utf8))
        fixture.markMissing()

        _ = try await fixture.database().refresh()

        XCTAssertEqual(try fixture.destinationData(), Data("offline".utf8))
        XCTAssertFalse(fixture.markerExists)
    }

    func testMissingPackageWithoutCopyThrows() async throws {
        let fixture = try AdoptionFixture()
        fixture.markMissing()

        do {
            _ = try await fixture.database().refresh()
            XCTFail("Expected a missing packaged database error")
        } catch let error as PackagedDatabaseAdoptionError {
            XCTAssertEqual(error, .missingPackagedDatabase(fileName: Self.fileName))
        } catch {
            XCTFail("Unexpected error: \(error)")
        }
    }

    func testWithoutAppIdentityKeepsHashVerifyAndWritesNoMarker() async throws {
        let fixture = try AdoptionFixture(sourceVersion: nil)
        try fixture.writePackage(Data("bundled".utf8))
        let database = try fixture.database()

        _ = try await database.refresh()
        _ = try await database.refresh()

        XCTAssertFalse(fixture.markerExists)
        XCTAssertEqual(fixture.resolutionCount, 2)
    }

    func testHashComparisonReadsPastOneChunkBoundary() async throws {
        let fixture = try AdoptionFixture()
        var payload = Data()
        var byte = UInt8(0)
        while payload.count < 1024 * 1024 + 257 {
            var block = Data()
            block.reserveCapacity(4096)
            for _ in 0..<4096 {
                block.append(byte)
                byte = byte &+ 17
            }
            payload.append(block)
        }
        payload = payload.prefix(1024 * 1024 + 257)
        var changedCopy = payload
        changedCopy[changedCopy.count - 1] = changedCopy[changedCopy.count - 1] ^ 0xff
        try fixture.writePackage(payload)
        try fixture.writeDestination(changedCopy)

        _ = try await fixture.database().refresh()

        XCTAssertEqual(try fixture.destinationData(), payload)
    }

    func testReplacementLeavesNoTemporaryFiles() async throws {
        let fixture = try AdoptionFixture()
        try fixture.writePackage(Data("updated".utf8))
        try fixture.writeDestination(Data("outdated".utf8))

        _ = try await fixture.database().refresh()

        let children = try FileManager.default.contentsOfDirectory(atPath: fixture.applicationDataURL.path)
        XCTAssertEqual(children.filter { $0.contains(".tmp") }, [])
    }

    func testInvalidPackageFileNameIsRejected() throws {
        for fileName in ["../packaged.sqlite", "nested/packaged.sqlite", "nested\\packaged.sqlite", "/", ".", "..", ""] {
            XCTAssertThrowsError(
                try BundledSQLiteDatabase(
                    fileName: fileName,
                    applicationDataDirectory: URL(fileURLWithPath: NSTemporaryDirectory()),
                    resourceLocator: CountingResourceLocator(rootURL: URL(fileURLWithPath: NSTemporaryDirectory())),
                    sourceVersion: Self.version
                )
            ) { error in
                XCTAssertEqual(error as? PackagedDatabaseAdoptionError, .invalidFileName(fileName))
            }
        }
    }

    func testSQLiteRejectsMultipleStatementsInsteadOfDroppingTheTail() async throws {
        let fixture = try AdoptionFixture()
        let databaseURL = fixture.applicationDataURL.appendingPathComponent("multi-statement.sqlite")
        let database = try SQLiteDatabase(path: databaseURL, mode: .readWriteCreate)

        do {
            try await database.execute("CREATE TABLE first_probe (id INTEGER); CREATE TABLE second_probe (id INTEGER)")
            XCTFail("Expected a multi-statement input error")
        } catch let error as SQLiteDatabaseError {
            XCTAssertEqual(error, .multipleStatementsUnsupported)
        } catch {
            XCTFail("Unexpected error: \(error)")
        }
        let tables = try await database.query("SELECT name FROM sqlite_master WHERE type = 'table'")
        await database.close()

        XCTAssertEqual(tables.count, 0)
    }

    func testSQLiteExecutesParameterizedQueriesAndPreservesValueTypes() async throws {
        let fixture = try AdoptionFixture()
        let databaseURL = fixture.applicationDataURL.appendingPathComponent("types.sqlite")
        let database = try SQLiteDatabase(path: databaseURL, mode: .readWriteCreate)

        try await database.execute(
            "CREATE TABLE value_probe (id INTEGER PRIMARY KEY, label TEXT, optional_text TEXT, weight REAL, payload BLOB)"
        )
        try await database.execute(
            "INSERT INTO value_probe VALUES (?, ?, ?, ?, ?)",
            parameters: [
                .integer(7),
                .text("שלום"),
                .null,
                .double(1.5),
                .blob(Data([0, 1, 2, 255]))
            ]
        )

        let rows = try await database.query("SELECT * FROM value_probe WHERE id = ?", parameters: [.integer(7)])
        await database.close()

        let row = try XCTUnwrap(rows.first)
        XCTAssertEqual(row["id"], .integer(7))
        XCTAssertEqual(row["label"], .text("שלום"))
        XCTAssertEqual(row["optional_text"], .null)
        XCTAssertEqual(row["weight"], .double(1.5))
        XCTAssertEqual(row["payload"], .blob(Data([0, 1, 2, 255])))
    }

    func testBundledSQLiteOpensReadOnlyAndQueriesTheContractShape() async throws {
        let fixture = try AdoptionFixture()
        try await fixture.writeContractSQLitePackage()

        let connection = try await fixture.database().database()
        let rows = try await connection.query(
            "SELECT s.id AS segment_id, s.perek_id AS perek_id, s.pasuk_id AS pasuk_id, " +
            "s.segment_type AS segment_type, v.value AS value, o.qri_ktiv_offset AS qri_ktiv_offset " +
            "FROM tanah_pasuk_segment s " +
            "LEFT JOIN tanah_pasuk_segment_value v ON v.id = s.id " +
            "LEFT JOIN tanah_pasuk_segment_qri_ktiv_offset o ON o.id = s.id " +
            "WHERE s.perek_id = ? ORDER BY s.pasuk_id, s.id",
            parameters: [.integer(1)]
        )

        XCTAssertEqual(rows.count, 2)
        XCTAssertEqual(rows[0]["segment_type"], .text("qri"))
        XCTAssertEqual(rows[0]["value"], .text("טקסט בדיקה"))
        XCTAssertEqual(rows[0]["qri_ktiv_offset"], .integer(3))
        XCTAssertEqual(rows[1]["segment_type"], .text("ptuha"))
        XCTAssertEqual(rows[1]["qri_ktiv_offset"], .null)

        do {
            try await connection.execute("CREATE TABLE write_probe (id INTEGER)")
            XCTFail("Expected the adopted database connection to be read-only")
        } catch let error as SQLiteDatabaseError {
            switch error {
            case .prepareFailed, .stepFailed:
                break
            default:
                XCTFail("Unexpected SQLite error: \(error)")
            }
        } catch {
            XCTFail("Unexpected error: \(error)")
        }
    }

    func testBundledDatabaseConcurrentConnectionsShareOneRefreshAndConnection() async throws {
        let fixture = try AdoptionFixture()
        try await fixture.writeContractSQLitePackage()
        let bundledDatabase = try fixture.database()

        async let first = bundledDatabase.database()
        async let second = bundledDatabase.database()
        let connections = try await (first, second)

        XCTAssertTrue(connections.0 === connections.1)
        XCTAssertEqual(fixture.resolutionCount, 1)
    }

    func testBundledContentDatabaseValidatesTanahSchemaAndExposesQueries() async throws {
        let contract = BundledContentDatabaseContracts.tanahView
        let fixture = try AdoptionFixture(fileName: contract.fileName)
        try await fixture.writeSQLitePackage(statements: Self.tanahSchemaStatements)

        let result = try await openContentDatabase(contract: contract, fixture: fixture)

        switch result {
        case let .ready(database, fingerprint):
            XCTAssertNil(fingerprint)
            let rows = try await database.query("SELECT COUNT(*) AS count FROM tanah_perek")
            await database.close()
            XCTAssertEqual(rows.first?["count"], .integer(0))
        case let .unavailable(reason, detail):
            XCTFail("Expected a ready Tanah database, got \(reason): \(detail)")
        }
    }

    func testBundledContentDatabaseValidatesCatalogFingerprintAndTypedRows() async throws {
        let contract = BundledContentDatabaseContracts.perushimCatalog
        let fixture = try AdoptionFixture(fileName: contract.fileName)
        try await fixture.writeSQLitePackage(statements: Self.catalogSchemaStatements + [
            "INSERT INTO _metadata (key, value) VALUES ('build_timestamp', '1700000000')",
            "INSERT INTO perush (id, name, priority) VALUES (1, 'תרגום', 0), (2, 'רש\"י', 100)"
        ])

        let result = try await openContentDatabase(contract: contract, fixture: fixture)

        switch result {
        case let .ready(database, fingerprint):
            XCTAssertEqual(fingerprint, "1700000000")
            let rows = try await database.query("SELECT name, priority FROM perush ORDER BY priority ASC")
            await database.close()
            XCTAssertEqual(rows.count, 2)
            XCTAssertEqual(rows[0]["name"], .text("תרגום"))
            XCTAssertEqual(rows[0]["priority"], .integer(0))
            XCTAssertEqual(rows[1]["name"], .text("רש\"י"))
            XCTAssertEqual(rows[1]["priority"], .integer(100))
        case let .unavailable(reason, detail):
            XCTFail("Expected a ready catalog database, got \(reason): \(detail)")
        }
    }

    func testBundledContentDatabaseRejectsSchemaMismatchWithoutPartialUse() async throws {
        let contract = BundledContentDatabaseContracts.tanahView
        let fixture = try AdoptionFixture(fileName: contract.fileName)
        try await fixture.writeSQLitePackage(
            statements: Self.tanahSchemaStatements.filter { !$0.contains("CREATE TABLE tanah_perek ") }
        )

        let result = try await openContentDatabase(contract: contract, fixture: fixture)

        XCTAssertEqual(
            result.unavailability?.reason,
            .schemaMismatch,
            "Expected a schema mismatch, got \(result.describeForTest)"
        )
        XCTAssertTrue(result.unavailability?.detail.contains("tanah_perek") == true)
    }

    func testBundledContentDatabaseRejectsMalformedCatalogBuildTimestamp() async throws {
        let contract = BundledContentDatabaseContracts.perushimCatalog
        let fixture = try AdoptionFixture(fileName: contract.fileName)
        try await fixture.writeSQLitePackage(statements: Self.catalogSchemaStatements + [
            "INSERT INTO _metadata (key, value) VALUES ('build_timestamp', 'corrupt')"
        ])

        let result = try await openContentDatabase(contract: contract, fixture: fixture)

        XCTAssertEqual(result.unavailability?.reason, .contentFingerprintMismatch)
    }

    func testBundledContentDatabaseRejectsMissingCatalogBuildTimestamp() async throws {
        let contract = BundledContentDatabaseContracts.perushimCatalog
        let fixture = try AdoptionFixture(fileName: contract.fileName)
        try await fixture.writeSQLitePackage(statements: Self.catalogSchemaStatements)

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

    func testBundledContentDatabaseRetainsReadableCopyWhenPackageReadFails() async throws {
        let contract = BundledContentDatabaseContracts.tanahView
        let fixture = try AdoptionFixture(fileName: contract.fileName)
        try await fixture.writeSQLitePackage(statements: Self.tanahSchemaStatements)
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
        case let .ready(database, _):
            await database.close()
        case let .unavailable(reason, detail):
            XCTFail("Expected the retained offline copy to open, got \(reason): \(detail)")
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
        try await fixture.writeSQLitePackage(statements: Self.tanahSchemaStatements)
        let contentDatabase = try BundledContentDatabase(
            contract: contract,
            applicationDataDirectory: fixture.applicationDataURL,
            resourceLocator: fixture.locator,
            sourceVersion: Self.version
        )

        guard case let .ready(first, _) = await contentDatabase.open(),
              case let .ready(second, _) = await contentDatabase.open() else {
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
        try await fixture.writeSQLitePackage(statements: Self.tanahSchemaStatements)
        try fixture.writeDestination(Data("corrupt".utf8))

        let result = try await openContentDatabase(contract: contract, fixture: fixture)

        switch result {
        case let .ready(database, _):
            await database.close()
        case let .unavailable(reason, detail):
            XCTFail("Expected the corrupt copy to be repaired, got \(reason): \(detail)")
        }
    }

    private func openContentDatabase(
        contract: BundledContentDatabaseContract,
        fixture: AdoptionFixture
    ) async throws -> ContentDatabaseOpenResult {
        let contentDatabase = try BundledContentDatabase(
            contract: contract,
            applicationDataDirectory: fixture.applicationDataURL,
            resourceLocator: fixture.locator,
            sourceVersion: Self.version
        )
        return await contentDatabase.open()
    }

    private static let tanahSchemaStatements = [
        "CREATE TABLE tanah_sefer (id INTEGER, name TEXT, tanach_us_name TEXT, perek_id_from INTEGER, perek_id_to INTEGER)",
        "CREATE TABLE tanah_perek (id INTEGER, perek INTEGER, header TEXT)",
        "CREATE TABLE tanah_additional (id INTEGER, sefer_id INTEGER, perek_from INTEGER, perek_to INTEGER, letter TEXT, tanach_us_name TEXT)",
        "CREATE TABLE tanah_pasuk_segment (id INTEGER, perek_id INTEGER, pasuk_id INTEGER, segment_type TEXT)",
        "CREATE TABLE tanah_pasuk_segment_value (id INTEGER, value TEXT)",
        "CREATE TABLE tanah_pasuk_segment_qri_ktiv_offset (id INTEGER, qri_ktiv_offset INTEGER)",
        "CREATE TABLE tanah_perek_date (perek_id INTEGER, cycle INTEGER, date INTEGER, hebdate TEXT, star_rise TEXT)",
        "CREATE TABLE tanah_reading_unit (division_id TEXT, unit_id TEXT, slug TEXT, sefer_id INTEGER, unit_order INTEGER, heading TEXT, closing_break INTEGER)",
        "CREATE TABLE tanah_reading_unit_range (division_id TEXT, unit_id TEXT, range_index INTEGER, auxiliary_ordinal INTEGER, auxiliary_id TEXT, auxiliary_label TEXT, start_perek_id INTEGER, start_pasuk INTEGER, start_segment_index INTEGER, end_perek_id INTEGER, end_pasuk INTEGER, end_segment_index INTEGER)",
        "CREATE TABLE tanah_perek_metric (perek_id INTEGER, word_count INTEGER, estimated_seconds INTEGER, words_per_minute INTEGER, calc_version INTEGER, source_hash TEXT)",
        "CREATE TABLE tanah_perek_pasuk_metric (perek_id INTEGER, pasuk INTEGER, word_count INTEGER, cumulative_words INTEGER, calc_version INTEGER)"
    ]

    private static let catalogSchemaStatements = [
        "CREATE TABLE _metadata (key TEXT, value TEXT)",
        "CREATE TABLE perush (id INTEGER, name TEXT, priority INTEGER)"
    ]

    private final class AdoptionFixture {
        let packageURL: URL
        let applicationDataURL: URL
        let destinationURL: URL
        let markerURL: URL
        let locator: CountingResourceLocator
        let fileName: String
        private let sourceVersion: PackagedContentVersion?
        private let temporary: TemporaryDirectory
        private var bundledDatabase: BundledSQLiteDatabase?

        convenience init() throws {
            try self.init(sourceVersion: BundledSQLiteDatabaseTests.version)
        }

        convenience init(fileName: String) throws {
            try self.init(sourceVersion: BundledSQLiteDatabaseTests.version, fileName: fileName)
        }

        init(sourceVersion: PackagedContentVersion?, fileName: String = BundledSQLiteDatabaseTests.fileName) throws {
            self.fileName = fileName
            temporary = try TemporaryDirectory()
            packageURL = temporary.url.appendingPathComponent("package", isDirectory: true)
            applicationDataURL = temporary.url.appendingPathComponent("app-data", isDirectory: true)
            try FileManager.default.createDirectory(at: packageURL, withIntermediateDirectories: true)
            try FileManager.default.createDirectory(at: applicationDataURL, withIntermediateDirectories: true)
            destinationURL = applicationDataURL.appendingPathComponent(fileName, isDirectory: false)
            markerURL = URL(fileURLWithPath: destinationURL.path + ".srcver")
            locator = CountingResourceLocator(rootURL: packageURL)
            self.sourceVersion = sourceVersion
        }

        var resolutionCount: Int {
            locator.resolutionCount(fileName: fileName)
        }

        var markerExists: Bool {
            var isDirectory = ObjCBool(false)
            let exists = FileManager.default.fileExists(atPath: markerURL.path, isDirectory: &isDirectory)
            return exists && !isDirectory.boolValue
        }

        func database() throws -> BundledSQLiteDatabase {
            if let bundledDatabase {
                return bundledDatabase
            }
            let created = try BundledSQLiteDatabase(
                fileName: fileName,
                applicationDataDirectory: applicationDataURL,
                resourceLocator: locator,
                sourceVersion: sourceVersion
            )
            bundledDatabase = created
            return created
        }

        func markMissing() {
            locator.markMissing()
        }

        func writePackage(_ data: Data) throws {
            try data.write(to: packageURL.appendingPathComponent(fileName), options: .withoutOverwriting)
        }

        func writeDestination(_ data: Data) throws {
            try data.write(to: destinationURL)
        }

        func destinationData() throws -> Data {
            try Data(contentsOf: destinationURL)
        }

        func markerText() throws -> String {
            try XCTUnwrap(String(data: Data(contentsOf: markerURL), encoding: .utf8))
        }

        func writeMarkerForCurrentDestination(version: PackagedContentVersion) throws {
            try Data(expectedMarker(version: version).utf8).write(to: markerURL)
        }

        func touchDestination(adding seconds: TimeInterval) throws {
            let attributes = try FileManager.default.attributesOfItem(atPath: destinationURL.path)
            let modificationDate = try XCTUnwrap(attributes[.modificationDate] as? Date)
            try FileManager.default.setAttributes(
                [.modificationDate: modificationDate.addingTimeInterval(seconds)],
                ofItemAtPath: destinationURL.path
            )
        }

        func expectedMarker(version: PackagedContentVersion) throws -> String {
            let attributes = try FileManager.default.attributesOfItem(atPath: destinationURL.path)
            let length = try XCTUnwrap((attributes[.size] as? NSNumber)?.int64Value)
            let modificationDate = try XCTUnwrap(attributes[.modificationDate] as? Date)
            let ticks = Int64((modificationDate.timeIntervalSince1970 + 62_135_596_800) * 10_000_000)
            return "\(version.sourceIdentifier):\(length):\(ticks)"
        }

        func writeSQLitePackage(statements: [String]) async throws {
            let packagedURL = packageURL.appendingPathComponent(fileName)
            let database = try SQLiteDatabase(path: packagedURL, mode: .readWriteCreate)
            for statement in statements {
                try await database.execute(statement)
            }
            await database.close()
        }

        func writeContractSQLitePackage() async throws {
            let packagedURL = packageURL.appendingPathComponent(fileName)
            let database = try SQLiteDatabase(path: packagedURL, mode: .readWriteCreate)
            try await database.execute(
                "CREATE TABLE tanah_pasuk_segment " +
                "(id INTEGER PRIMARY KEY, perek_id INTEGER, pasuk_id INTEGER, segment_type TEXT)"
            )
            try await database.execute(
                "CREATE TABLE tanah_pasuk_segment_value (id INTEGER PRIMARY KEY, value TEXT)"
            )
            try await database.execute(
                "CREATE TABLE tanah_pasuk_segment_qri_ktiv_offset (id INTEGER PRIMARY KEY, qri_ktiv_offset INTEGER)"
            )
            try await database.execute(
                "INSERT INTO tanah_pasuk_segment VALUES (?, ?, ?, ?)",
                parameters: [.integer(11), .integer(1), .integer(1), .text("qri")]
            )
            try await database.execute(
                "INSERT INTO tanah_pasuk_segment VALUES (?, ?, ?, ?)",
                parameters: [.integer(12), .integer(1), .integer(1), .text("ptuha")]
            )
            try await database.execute(
                "INSERT INTO tanah_pasuk_segment_value VALUES (?, ?)",
                parameters: [.integer(11), .text("טקסט בדיקה")]
            )
            try await database.execute(
                "INSERT INTO tanah_pasuk_segment_value VALUES (?, ?)",
                parameters: [.integer(12), .text("פתוחה")]
            )
            try await database.execute(
                "INSERT INTO tanah_pasuk_segment_qri_ktiv_offset VALUES (?, ?)",
                parameters: [.integer(11), .integer(3)]
            )
            await database.close()
        }
    }
}

private extension ContentDatabaseOpenResult {
    var unavailability: (reason: ContentDatabaseUnavailableReason, detail: String)? {
        guard case let .unavailable(reason, detail) = self else {
            return nil
        }
        return (reason, detail)
    }

    var describeForTest: String {
        switch self {
        case .ready:
            return "ready"
        case let .unavailable(reason, detail):
            return "\(reason): \(detail)"
        }
    }
}
