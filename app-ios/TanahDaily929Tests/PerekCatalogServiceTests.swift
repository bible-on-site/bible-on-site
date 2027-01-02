import Foundation
import TanahFeatureState
import TanahPlatform
import XCTest

final class PerekCatalogServiceTests: XCTestCase {
    private static let today = 5_780_0101

    func testExactGenesisReferenceRanksAheadOfEarlierHeaderMatchesOnFirstPage() async throws {
        let fixture = try AdoptionFixture(fileName: BundledContentDatabaseContracts.tanahView.fileName)
        let service = try await makeGenesisSearchService(fixture: fixture)
        for reference in ["בְּרֵאשִׁית מ׳", "בראשית 40", "40"] {
            let result = try await service.search(reference, kinds: [.perek], authors: [], todayDateNumber: Self.today)
            XCTAssertEqual(result.hits.first?.destination, .route(.calendarReader(.calendar(perekID: 40))))
        }
    }

    func testMixedGenesisSearchIncludesPasukWhenPerakimFillThePage() async throws {
        let fixture = try AdoptionFixture(fileName: BundledContentDatabaseContracts.tanahView.fileName)
        let service = try await makeGenesisSearchService(fixture: fixture)
        for limit in [10, 50] {
            let result = try await service.search(
                "בראשית", kinds: [.perek, .pasuk], authors: [], todayDateNumber: Self.today, limit: limit
            )
            XCTAssertEqual(result.hits.count, limit)
            XCTAssertTrue(result.hits.contains { $0.kind == .perek })
            let firstPasuk = SearchDestination.route(.calendarReader(.calendar(perekID: 1, pasukNumber: 1)))
            XCTAssertEqual(result.hits.first(where: { $0.kind == .pasuk })?.destination, firstPasuk)
            XCTAssertFalse(result.scriptureUnavailable)
        }

        let perekOnly = try await service.search(
            "מעשה", kinds: [.perek, .pasuk], authors: [], todayDateNumber: Self.today
        )
        XCTAssertEqual(perekOnly.hits.map(\.kind), Array(repeating: .perek, count: 10))
    }

    private func makeGenesisSearchService(fixture: AdoptionFixture) async throws -> SearchService {
        var statements = BundledSQLiteTestData.tanahSchemaStatements
        statements.append("INSERT INTO tanah_sefer VALUES (1, 'בראשית', 'Genesis', 1, 50)")
        statements += (1...50).map { "INSERT INTO tanah_perek VALUES (\($0), \($0), 'מעשה')" }
        statements += [
            "INSERT INTO tanah_pasuk_segment VALUES (11, 1, 1, 'qri')",
            "INSERT INTO tanah_pasuk_segment_value VALUES (11, 'בְּרֵאשִׁית בָּרָא')"
        ]
        try await fixture.writeSQLitePackage(statements: statements)
        return SearchService(catalogService: try makeCatalogService(fixture: fixture))
    }

    func testHebrewPerekNumberMatchesTehillimPerekOneHundredWithinResultLimit() async throws {
        let fixture = try AdoptionFixture(fileName: BundledContentDatabaseContracts.tanahView.fileName)
        var statements = BundledSQLiteTestData.tanahSchemaStatements
        statements.append("INSERT INTO tanah_sefer VALUES (27, 'תהילים', 'Psalms', 1, 150)")
        statements += (1...150).map { "INSERT INTO tanah_perek VALUES (\($0), \($0), 'מזמור')" }
        try await fixture.writeSQLitePackage(statements: statements)

        let service = SearchService(catalogService: try makeCatalogService(fixture: fixture))
        let result = try await service.search(
            "תהילים ק", kinds: [.perek], authors: [], todayDateNumber: Self.today, limit: 50
        )
        XCTAssertEqual(result.hits.first?.destination, .route(.calendarReader(.calendar(perekID: 100))))
    }

    func testSearchUsesBundledPerekAndPasukTextAndKeepsThePasukAnchor() async throws {
        let fixture = try AdoptionFixture(fileName: BundledContentDatabaseContracts.tanahView.fileName)
        try await fixture.writeSQLitePackage(statements: catalogFixtureStatements(includeScheduleRows: true))
        let service = SearchService(catalogService: try makeCatalogService(fixture: fixture))
        let perek = try await service.search("שְׁמוּאֵל ב א", kinds: [.perek], authors: [], todayDateNumber: Self.today)
        XCTAssertTrue(perek.hits.contains { $0.destination == .route(.calendarReader(.calendar(perekID: 5))) })
        let pasuk = try await service.search("על אלהים", kinds: [.pasuk], authors: [], todayDateNumber: Self.today)
        XCTAssertEqual(pasuk.hits.map(\.destination), [.route(.calendarReader(.calendar(perekID: 1, pasukNumber: 1)))])
        XCTAssertFalse(pasuk.scriptureUnavailable)
    }

    func testPasukEndingInSofPasukRanksAsAnExactPhraseMatch() async throws {
        let fixture = try AdoptionFixture(fileName: BundledContentDatabaseContracts.tanahView.fileName)
        let statements =
            catalogFixtureStatements(includeScheduleRows: true) + [
                "INSERT INTO tanah_pasuk_segment VALUES (16, 1, 16, 'qri')",
                "INSERT INTO tanah_pasuk_segment VALUES (17, 1, 17, 'qri')",
                "INSERT INTO tanah_pasuk_segment_value VALUES (16, 'הָאָרֶץ עַל')",
                "INSERT INTO tanah_pasuk_segment_value VALUES (17, 'לְהָאִיר עַל־הָאָרֶץ׃')"
            ]
        try await fixture.writeSQLitePackage(statements: statements)

        let service = SearchService(catalogService: try makeCatalogService(fixture: fixture))
        let result = try await service.search(
            "על הארץ", kinds: [.pasuk], authors: [], todayDateNumber: Self.today, limit: 1
        )
        XCTAssertEqual(result.hits.map(\.title), ["בראשית א יז"])
        XCTAssertEqual(SearchText.normalize("עַל׀הָאָרֶץ׃"), "על הארץ")
    }

    func testAdoptedBundledDatabaseProducesCatalogScheduleAdditionalsAndPasukCounts() async throws {
        let contract = BundledContentDatabaseContracts.tanahView
        let fixture = try AdoptionFixture(fileName: contract.fileName)
        try await fixture.writeSQLitePackage(statements: catalogFixtureStatements(includeScheduleRows: true))
        let service = try makeCatalogService(fixture: fixture)

        let catalog = try await service.loadCatalog(todayDateNumber: Self.today)

        XCTAssertEqual(catalog.entries.map(\.perekID), [1, 2, 3, 4, 5])
        XCTAssertEqual(catalog.displayCycle, 1)
        XCTAssertEqual(catalog.todaysPerekID(dateNumber: Self.today), 1)
        let genesis = try XCTUnwrap(catalog.perek(1))
        XCTAssertEqual(genesis.source, "בראשית א")
        XCTAssertEqual(genesis.date, "5780-01-01")
        XCTAssertEqual(genesis.hebrewDate, "א תשרי תשפ")
        XCTAssertEqual(genesis.hebrewDateNumeric, Self.today)
        XCTAssertEqual(genesis.tseit, "17:00")

        let samuelFirstOpening = try XCTUnwrap(catalog.perek(3))
        XCTAssertEqual(samuelFirstOpening.perekNumber, 1)
        XCTAssertEqual(samuelFirstOpening.additional, 1)
        XCTAssertEqual(samuelFirstOpening.source, "שמואל א א")
        XCTAssertEqual(samuelFirstOpening.seferTanahUsName, "Samuel I")

        let samuelFirstContinuation = try XCTUnwrap(catalog.perek(4))
        XCTAssertEqual(samuelFirstContinuation.perekNumber, 2)
        XCTAssertEqual(samuelFirstContinuation.source, "שמואל א ב")

        let samuelSecondOpening = try XCTUnwrap(catalog.perek(5))
        XCTAssertEqual(samuelSecondOpening.perekNumber, 1)
        XCTAssertEqual(samuelSecondOpening.additional, 2)
        XCTAssertEqual(samuelSecondOpening.source, "שמואל ב א")
        XCTAssertEqual(samuelSecondOpening.seferTanahUsName, "Samuel II")

        let pasukCount = try await service.pasukCount(perekID: 1)
        XCTAssertEqual(pasukCount, 2)

        let pesukim = try await service.pesukim(perekID: 1)
        XCTAssertEqual(
            pesukim,
            [
                PerekPasuk(number: 1, text: "בְּרֵאשִׁית עַל־אֱלֹהִים"),
                PerekPasuk(number: 2, text: "וְהָאָרֶץ")
            ]
        )
    }

    func testBatchDisplayPesukimPreserveEveryRequestedPerekAndCachedReadsDoNotRequery() async throws {
        let contract = BundledContentDatabaseContracts.tanahView
        let fixture = try AdoptionFixture(fileName: contract.fileName)
        try await fixture.writeSQLitePackage(statements: catalogFixtureStatements(includeScheduleRows: true))
        let databaseURL = fixture.packageURL.appendingPathComponent(contract.fileName, isDirectory: false)
        let database = try SQLiteDatabase(path: databaseURL)
        let service = PerekCatalogService(openDatabase: { .ready(database: database, fingerprint: nil) })

        let batch = try await service.pesukim(perekIDs: [999, 2, 1, 1])
        XCTAssertEqual(
            batch[1],
            [
                PerekPasuk(number: 1, text: "בְּרֵאשִׁית עַל־אֱלֹהִים"),
                PerekPasuk(number: 2, text: "וְהָאָרֶץ")
            ]
        )
        XCTAssertEqual(batch[2], [])
        XCTAssertEqual(batch[999], [])

        await database.close()
        XCTAssertEqual(try await service.pesukim(perekID: 1), batch[1])
        XCTAssertEqual(try await service.pesukim(perekID: 2), [])
        do {
            _ = try await service.pesukim(perekID: 3)
            XCTFail("Expected an uncached perek to require the closed database")
        } catch let error as SQLiteDatabaseError {
            XCTAssertEqual(error, .closed)
        } catch {
            XCTFail("Expected the closed database error, got \(error)")
        }
    }

    func testCatalogAndPasukReadsReuseOneAdoptedDatabaseOpening() async throws {
        let contract = BundledContentDatabaseContracts.tanahView
        let fixture = try AdoptionFixture(fileName: contract.fileName)
        try await fixture.writeSQLitePackage(statements: catalogFixtureStatements(includeScheduleRows: true))
        let recorder = OfflineShellEventRecorder()
        let contentDatabase = try BundledContentDatabase(
            contract: contract,
            applicationDataDirectory: fixture.applicationDataURL,
            resourceLocator: fixture.locator,
            sourceVersion: BundledSQLiteTestData.version
        )
        let service = PerekCatalogService(openDatabase: {
            await recorder.record("open")
            return await contentDatabase.open()
        })

        _ = try await service.loadCatalog(todayDateNumber: Self.today)
        _ = try await service.loadCatalog(todayDateNumber: Self.today)
        _ = try await service.pasukCount(perekID: 1)

        await xctAssertEqualAsync(await recorder.count(of: "open"), 1)
    }

    func testMissingOrCorruptBundledContentSurfacesTypedUnavailableInsteadOfThrowingSQLiteDetails() async {
        let service = PerekCatalogService(openDatabase: {
            .unavailable(reason: .schemaMismatch, detail: "fixture schema mismatch")
        })

        do {
            _ = try await service.loadCatalog(todayDateNumber: Self.today)
            XCTFail("Expected catalog loading to fail")
        } catch let error as PerekCatalogServiceError {
            XCTAssertEqual(error, .contentUnavailable(.schemaMismatch))
        } catch {
            XCTFail("Expected a typed catalog error, got \(error)")
        }
    }

    func testCatalogSurvivesEmptyScheduleRowsAndFallsBackToPerekOne() async throws {
        let contract = BundledContentDatabaseContracts.tanahView
        let fixture = try AdoptionFixture(fileName: contract.fileName)
        try await fixture.writeSQLitePackage(statements: catalogFixtureStatements(includeScheduleRows: false))
        let service = try makeCatalogService(fixture: fixture)

        let catalog = try await service.loadCatalog(todayDateNumber: Self.today)

        XCTAssertEqual(catalog.entries.count, 5)
        XCTAssertEqual(catalog.schedule.confirmedCycleCount, 0)
        XCTAssertEqual(catalog.todaysPerekID(dateNumber: Self.today), 1)
        XCTAssertEqual(catalog.perek(1)?.date, "")
        XCTAssertEqual(catalog.perek(1)?.hebrewDate, "")
    }

    private func makeCatalogService(fixture: AdoptionFixture) throws -> PerekCatalogService {
        let contentDatabase = try BundledContentDatabase(
            contract: BundledContentDatabaseContracts.tanahView,
            applicationDataDirectory: fixture.applicationDataURL,
            resourceLocator: fixture.locator,
            sourceVersion: BundledSQLiteTestData.version
        )
        return PerekCatalogService(bundledDatabase: contentDatabase)
    }

    private func catalogFixtureStatements(includeScheduleRows: Bool) -> [String] {
        var statements = BundledSQLiteTestData.tanahSchemaStatements
        statements.append(contentsOf: [
            "INSERT INTO tanah_sefer VALUES (1, 'בראשית', 'Genesis', 1, 2)",
            "INSERT INTO tanah_sefer VALUES (8, 'שמואל', 'Samuel', 3, 5)",
            "INSERT INTO tanah_additional VALUES (1, 8, 3, 4, 'א', 'Samuel I')",
            "INSERT INTO tanah_additional VALUES (2, 8, 5, 5, 'ב', 'Samuel II')",
            "INSERT INTO tanah_perek VALUES (1, 1, 'בראשית')",
            "INSERT INTO tanah_perek VALUES (2, 2, 'נח')",
            "INSERT INTO tanah_perek VALUES (3, 1, 'שמואל א')",
            "INSERT INTO tanah_perek VALUES (4, 2, 'שמואל א')",
            "INSERT INTO tanah_perek VALUES (5, 1, 'שמואל ב')",
            "INSERT INTO tanah_pasuk_segment VALUES (11, 1, 1, 'qri')",
            "INSERT INTO tanah_pasuk_segment VALUES (12, 1, 1, 'ktiv')",
            "INSERT INTO tanah_pasuk_segment VALUES (13, 1, 2, 'qri')",
            "INSERT INTO tanah_pasuk_segment VALUES (14, 1, 1, 'qri')",
            "INSERT INTO tanah_pasuk_segment VALUES (15, 1, 1, 'qri')",
            "INSERT INTO tanah_pasuk_segment_value VALUES (11, 'בְּרֵאשִׁית')",
            "INSERT INTO tanah_pasuk_segment_value VALUES (12, 'כתיב')",
            "INSERT INTO tanah_pasuk_segment_value VALUES (13, 'וְהָאָרֶץ')",
            "INSERT INTO tanah_pasuk_segment_value VALUES (14, 'עַל־')",
            "INSERT INTO tanah_pasuk_segment_value VALUES (15, 'אֱלֹהִים')"
        ])
        if includeScheduleRows {
            statements.append(contentsOf: [
                "INSERT INTO tanah_perek_date VALUES (1, 1, 57800101, 57800101, '17:00')",
                "INSERT INTO tanah_perek_date VALUES (2, 1, 57800102, 57800102, '17:01')",
                "INSERT INTO tanah_perek_date VALUES (3, 1, 57800103, 57800103, '17:02')",
                "INSERT INTO tanah_perek_date VALUES (4, 1, 57800104, 57800104, '17:03')",
                "INSERT INTO tanah_perek_date VALUES (5, 1, 57800107, 57800107, '17:04')"
            ])
        }
        return statements
    }
}
