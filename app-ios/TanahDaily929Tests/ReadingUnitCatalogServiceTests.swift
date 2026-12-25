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

    private func readingDivisionFixtureStatements() -> [String] {
        var statements = BundledSQLiteTestData.tanahSchemaStatements
        statements.append(contentsOf: [
            "INSERT INTO tanah_sefer VALUES (1, 'בראשית', 'Genesis', 1, 2)",
            "INSERT INTO tanah_reading_unit VALUES ('parasha', 1, 'בראשית', 1, 1, 'בראשית', NULL)",
            "INSERT INTO tanah_reading_unit VALUES ('parasha', 2, 'נח', 1, 2, 'נח', NULL)",
            "INSERT INTO tanah_reading_unit VALUES ('masora', 1, 'מסורה-א', 1, 1, 'מסורה א', 'ptuha')",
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
