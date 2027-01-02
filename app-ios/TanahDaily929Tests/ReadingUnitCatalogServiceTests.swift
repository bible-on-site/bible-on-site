import Foundation
import TanahFeatureState
import TanahPlatform
import XCTest

final class ReadingUnitCatalogServiceTests: XCTestCase {
    func testParashaCatalogLoadsPrimaryRangesAndOrderedHaftaraVariants() async throws {
        let contract = BundledContentDatabaseContracts.tanahView
        let fixture = try AdoptionFixture(fileName: contract.fileName)
        try await fixture.writeSQLitePackage(statements: readingDivisionFixtureStatements())
        let service = try makeCatalogService(fixture: fixture)

        let catalog = try await service.readingDivisionCatalog(divisionID: .parasha)

        XCTAssertEqual(catalog.divisionID, .parasha)
        XCTAssertEqual(catalog.units.map(\.unitID), [1, 2])
        let first = try XCTUnwrap(catalog.unit(1))
        XCTAssertEqual(first.slug, "בראשית")
        XCTAssertEqual(first.seferName, "בראשית")
        XCTAssertNil(first.closingBreak)
        XCTAssertEqual(first.ranges, [makeRange(startPerek: 1, startPasuk: 1, endPerek: 2, endPasuk: 8)])
        XCTAssertEqual(first.auxiliaryReadings.map(\.id), ["haftara-sefaradi", "haftara-ashkenazi"])
        XCTAssertEqual(first.auxiliaryReadings.map(\.label), ["ספרדים", "אשכנזים"])
        XCTAssertEqual(first.auxiliaryReadings[0].ranges.count, 1)
        XCTAssertEqual(
            first.auxiliaryReadings[1].ranges,
            [
                makeRange(startPerek: 3, startPasuk: 5, endPerek: 3, endPasuk: 10),
                makeRange(startPerek: 4, startPasuk: 1, endPerek: 4, endPasuk: 2)
            ]
        )
        XCTAssertEqual(catalog.unit(2)?.heading, "נח")
        XCTAssertTrue(first.aliyahLayers.isEmpty)
    }

    func testParashaCatalogLoadsBaseAndMovingAlternativesForJoinedReadings() async throws {
        let fixture = try AdoptionFixture(fileName: BundledContentDatabaseContracts.tanahView.fileName)
        try await fixture.writeSQLitePackage(statements: readingDivisionFixtureStatements() + aliyahFixtureStatements())
        let service = try makeCatalogService(fixture: fixture)

        let catalog = try await service.readingDivisionCatalog(divisionID: .parasha)
        let layers = try XCTUnwrap(catalog.unit(1)).aliyahLayers

        XCTAssertEqual(layers.map(\.customID), [nil, "חב\"ד"])
        XCTAssertEqual(layers.map(\.joinedReadingLabel), ["בראשית-נח", "בראשית-נח"])
        XCTAssertEqual(layers.map(\.applicability), ["ישראל", "ישראל"])
        XCTAssertEqual(layers.map { $0.boundaries.map(\.ordinal) }, [[1, 2], [1, 2]])
        XCTAssertEqual(layers.map { $0.boundaries.map(\.start.pasuk) }, [[1, 8], [1, 10]])
        XCTAssertEqual(catalog.unit(2)?.aliyahLayers, layers)
        let masora = try await service.readingDivisionCatalog(divisionID: .masora)
        XCTAssertEqual(masora.unit(1)?.aliyahLayers, [])
    }

    func testDivisionCatalogCacheServesRepeatReadsWithoutRequeryingContent() async throws {
        let contract = BundledContentDatabaseContracts.tanahView
        let fixture = try AdoptionFixture(fileName: contract.fileName)
        try await fixture.writeSQLitePackage(statements: readingDivisionFixtureStatements())
        let databaseURL = fixture.packageURL.appendingPathComponent(contract.fileName, isDirectory: false)
        let database = try SQLiteDatabase(path: databaseURL)
        let service = PerekCatalogService(openDatabase: { .ready(database: database, fingerprint: nil) })
        let parasha = try await service.readingDivisionCatalog(divisionID: .parasha)
        let masora = try await service.readingDivisionCatalog(divisionID: .masora)

        await database.close()

        XCTAssertEqual(try await service.readingDivisionCatalog(divisionID: .parasha), parasha)
        XCTAssertEqual(try await service.readingDivisionCatalog(divisionID: .masora), masora)
    }

    func testUnitIDsRemainScopedToTheirDivision() async throws {
        let contract = BundledContentDatabaseContracts.tanahView
        let fixture = try AdoptionFixture(fileName: contract.fileName)
        try await fixture.writeSQLitePackage(statements: readingDivisionFixtureStatements())
        let service = try makeCatalogService(fixture: fixture)

        let masora = try await service.readingDivisionCatalog(divisionID: .masora)
        let parasha = try await service.readingDivisionCatalog(divisionID: .parasha)

        XCTAssertEqual(masora.unit(1)?.heading, "מסורה א")
        XCTAssertEqual(masora.unit(1)?.closingBreak, .ptuha)
        XCTAssertEqual(masora.unit(1)?.ranges.first?.start.segmentIndex, 1)
        XCTAssertEqual(masora.unit(1)?.ranges.first?.end.segmentIndex, 2)
        XCTAssertEqual(parasha.unit(1)?.heading, "בראשית")
    }

    func testDivisionWithoutRowsLoadsAnEmptyCatalogWithoutThrowing() async throws {
        let fixture = try AdoptionFixture(fileName: BundledContentDatabaseContracts.tanahView.fileName)
        try await fixture.writeSQLitePackage(statements: BundledSQLiteTestData.tanahSchemaStatements)
        let service = try makeCatalogService(fixture: fixture)

        let catalog = try await service.readingDivisionCatalog(divisionID: .parasha)

        XCTAssertEqual(catalog.divisionID, .parasha)
        XCTAssertTrue(catalog.units.isEmpty)
    }

    func testAuxiliaryRowsRemainSeparateWhenOneOrdinalRepeats() async throws {
        let fixture = try AdoptionFixture(fileName: BundledContentDatabaseContracts.tanahView.fileName)
        var statements = readingDivisionFixtureStatements()
        statements.append(contentsOf: [
            "INSERT INTO tanah_reading_unit_range VALUES "
                + "('parasha', 1, 0, 2, 'haftara-temani', 'תימנים', 3, 5, NULL, 3, 8, NULL)",
            "INSERT INTO tanah_reading_unit_range VALUES "
                + "('parasha', 1, 0, 2, 'haftara-ashkenazi-temani', 'אשכנזים ותימנים', "
                + "3, 9, NULL, 3, 12, NULL)"
        ])
        try await fixture.writeSQLitePackage(statements: statements)
        let service = try makeCatalogService(fixture: fixture)

        let catalog = try await service.readingDivisionCatalog(divisionID: .parasha)
        let auxiliaryIDs = try XCTUnwrap(catalog.unit(1)).auxiliaryReadings.map(\.id)

        XCTAssertEqual(
            Set(auxiliaryIDs),
            ["haftara-sefaradi", "haftara-ashkenazi", "haftara-temani", "haftara-ashkenazi-temani"]
        )
        let shared = try XCTUnwrap(catalog.unit(1)).auxiliaryReadings.first {
            $0.id == "haftara-ashkenazi-temani"
        }
        XCTAssertEqual(shared?.label, "אשכנזים ותימנים")
    }

    func testMalformedRangeRowsAndUnitsWithoutPrimaryRangesAreDropped() async throws {
        let fixture = try AdoptionFixture(fileName: BundledContentDatabaseContracts.tanahView.fileName)
        var statements = readingDivisionFixtureStatements()
        statements.append(contentsOf: [
            "INSERT INTO tanah_reading_unit VALUES ('parasha', 3, 'invalid', 1, 3, 'invalid', NULL)",
            "INSERT INTO tanah_reading_unit VALUES ('parasha', 4, 'empty', 1, 4, 'empty', NULL)",
            "INSERT INTO tanah_reading_unit_range VALUES "
                + "('parasha', 3, 0, NULL, NULL, NULL, 2, 8, NULL, 1, 1, NULL)"
        ])
        try await fixture.writeSQLitePackage(statements: statements)
        let service = try makeCatalogService(fixture: fixture)

        let catalog = try await service.readingDivisionCatalog(divisionID: .parasha)

        XCTAssertEqual(catalog.units.map(\.unitID), [1, 2])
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

    private func aliyahFixtureStatements() -> [String] {
        [
            "CREATE TABLE tanah_parasha_reading (id TEXT, kind TEXT, applicability TEXT)",
            "CREATE TABLE tanah_parasha_reading_unit "
                + "(reading_id TEXT, division_id TEXT, unit_id INT, unit_position INT)",
            "CREATE TABLE tanah_parasha_aliyah_scheme (id TEXT, label TEXT, scheme_order INT)",
            "CREATE TABLE tanah_parasha_aliyah (reading_id TEXT, scheme_id TEXT, ordinal INT, role TEXT, label TEXT, "
                + "start_perek_id INT, start_pasuk INT)",
            "CREATE TABLE tanah_parasha_aliyah_alternative (reading_id TEXT, scheme_id TEXT, ordinal INT, "
                + "alternative INT, custom TEXT, source TEXT, start_perek_id INT, start_pasuk INT)",
            "INSERT INTO tanah_parasha_reading VALUES ('joined', 'joined', 'ישראל')",
            "INSERT INTO tanah_parasha_reading_unit VALUES ('joined', 'parasha', 2, 2), ('joined', 'parasha', 1, 1)",
            "INSERT INTO tanah_parasha_aliyah_scheme VALUES ('shabbat', 'שבת', 1)",
            "INSERT INTO tanah_parasha_aliyah VALUES ('joined', 'shabbat', 2, 'regular', 'שני', 2, 8), "
                + "('joined', 'shabbat', 1, 'regular', 'ראשון', 1, 1)",
            "INSERT INTO tanah_parasha_aliyah_alternative VALUES ('joined', 'shabbat', 2, 1, 'חב\"ד', NULL, 2, 10), "
                + "('joined', 'shabbat', 2, 2, NULL, 'source', 2, 8)"
        ]
    }

    private func readingDivisionFixtureStatements() -> [String] {
        var statements = BundledSQLiteTestData.tanahSchemaStatements
        statements.append(contentsOf: [
            "INSERT INTO tanah_sefer VALUES (1, 'בראשית', 'Genesis', 1, 2)",
            "INSERT INTO tanah_reading_unit VALUES ('parasha', 1, 'בראשית', 1, 1, 'בראשית', NULL)",
            "INSERT INTO tanah_reading_unit VALUES ('parasha', 2, 'נח', 1, 2, 'נח', NULL)",
            "INSERT INTO tanah_reading_unit VALUES ('masora', 1, '1', 1, 1, 'מסורה א', 'ptuha')",
            "INSERT INTO tanah_reading_unit_range VALUES "
                + "('parasha', 1, 0, NULL, NULL, NULL, 1, 1, NULL, 2, 8, NULL)",
            "INSERT INTO tanah_reading_unit_range VALUES "
                + "('parasha', 1, 0, 0, 'haftara-sefaradi', 'ספרדים', 3, 5, NULL, 3, 21, NULL)",
            "INSERT INTO tanah_reading_unit_range VALUES "
                + "('parasha', 1, 0, 1, 'haftara-ashkenazi', 'אשכנזים', 3, 5, NULL, 3, 10, NULL)",
            "INSERT INTO tanah_reading_unit_range VALUES "
                + "('parasha', 1, 1, 1, 'haftara-ashkenazi', 'אשכנזים', 4, 1, NULL, 4, 2, NULL)",
            "INSERT INTO tanah_reading_unit_range VALUES "
                + "('parasha', 2, 0, NULL, NULL, NULL, 2, 9, NULL, 2, 32, NULL)",
            "INSERT INTO tanah_reading_unit_range VALUES "
                + "('masora', 1, 0, NULL, NULL, NULL, 1, 1, 1, 1, 2, 2)"
        ])
        return statements
    }
}
