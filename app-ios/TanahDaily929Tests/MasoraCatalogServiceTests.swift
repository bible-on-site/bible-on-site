import Foundation
import TanahFeatureState
import TanahPlatform
import XCTest

final class MasoraCatalogServiceTests: XCTestCase {
    func testSegmentedPesukimPreserveCanonicalTypesOrderMarkersAndQriKtivOffsets() async throws {
        let service = try await makeService(extraStatements: validMasoraFixtureStatements())

        let pesukim = try await service.segmentedPesukim(perekID: 1)

        XCTAssertEqual(pesukim.map(\.number), [1])
        let segments = try XCTUnwrap(pesukim.first).segments
        XCTAssertEqual(segments.map(\.type), [.qri, .stuma, .ktiv, .qri])
        XCTAssertEqual(segments.map(\.value), ["בְּרֵאשִׁית", "", "כתיב", "קְרִי"])
        XCTAssertEqual(segments.map(\.pairedOffset), [nil, nil, 1, -1])

        let pesukimByPerek = try await service.segmentedPesukim(perekIDs: [2, 1])
        XCTAssertEqual(pesukimByPerek[1]?.map(\.number), [1])
        XCTAssertEqual(pesukimByPerek[2]?.first?.segments.map(\.type), [.ptuha])
    }

    func testSegmentedPesukimRejectUnknownSegmentTypeInsteadOfGuessingText() async throws {
        let service = try await makeService(extraStatements: [
            "INSERT INTO tanah_pasuk_segment VALUES (90, 1, 1, 'nun-hafucha')"
        ])

        do {
            _ = try await service.segmentedPesukim(perekID: 1)
            XCTFail("Expected malformed segment content to fail")
        } catch let error as PerekCatalogServiceError {
            XCTAssertEqual(error, .malformedPasukContent)
        } catch {
            XCTFail("Expected a typed catalog error, got \(error)")
        }
    }

    func testSegmentedPesukimRejectTextSegmentsWithoutValues() async throws {
        let service = try await makeService(extraStatements: [
            "INSERT INTO tanah_pasuk_segment VALUES (91, 1, 1, 'qri')"
        ])

        do {
            _ = try await service.segmentedPesukim(perekID: 1)
            XCTFail("Expected malformed segment content to fail")
        } catch let error as PerekCatalogServiceError {
            XCTAssertEqual(error, .malformedPasukContent)
        } catch {
            XCTFail("Expected a typed catalog error, got \(error)")
        }
    }

    func testMasoraCatalogLoadsSparseOrderedUnitsWithSegmentBoundsAndClosingBreaks() async throws {
        let service = try await makeService(extraStatements: validMasoraFixtureStatements())

        let catalog = try await service.readingDivisionCatalog(divisionID: .masora)

        XCTAssertEqual(catalog.units.map(\.unitID), [1, 3])
        let first = try XCTUnwrap(catalog.unit(1))
        XCTAssertEqual(first.slug, "1")
        XCTAssertEqual(first.heading, "בראשית פרשה א")
        XCTAssertEqual(first.closingBreak, .ptuha)
        XCTAssertEqual(first.ranges.count, 1)
        XCTAssertNil(first.ranges[0].start.segmentIndex)
        XCTAssertEqual(first.ranges[0].end.segmentIndex, 1)

        let third = try XCTUnwrap(catalog.unit(3))
        XCTAssertEqual(third.closingBreak, .stuma)
        XCTAssertEqual(third.ranges[0].start.segmentIndex, 2)
        XCTAssertEqual(third.ranges[0].end.segmentIndex, 0)
        XCTAssertEqual(catalog.unitContainingPasuk(perekID: 1, pasuk: 2)?.unitID, 1)
        XCTAssertNil(catalog.unitContainingPasuk(perekID: 1, pasuk: 3))
        XCTAssertEqual(catalog.unitContainingPasuk(perekID: 1, pasuk: 4)?.unitID, 3)
    }

    func testMasoraCatalogDropsUnitsWhoseSlugDoesNotMatchDecimalUnitID() async throws {
        let service = try await makeService(extraStatements: [
            "INSERT INTO tanah_reading_unit VALUES ('masora', 8, 'parasha-8', 1, 8, 'בראשית פרשה ח', 'ptuha')",
            "INSERT INTO tanah_reading_unit_range VALUES "
                + "('masora', 8, 0, NULL, NULL, NULL, 1, 1, NULL, 1, 1, NULL)"
        ])

        let catalog = try await service.readingDivisionCatalog(divisionID: .masora)

        XCTAssertTrue(catalog.units.isEmpty)
    }

    func testMasoraCatalogDropsSamePasukRangesWithReversedSegmentBounds() async throws {
        let service = try await makeService(extraStatements: [
            "INSERT INTO tanah_reading_unit VALUES ('masora', 9, '9', 1, 9, 'בראשית פרשה ט', 'ptuha')",
            "INSERT INTO tanah_reading_unit_range VALUES "
                + "('masora', 9, 0, NULL, NULL, NULL, 1, 1, 4, 1, 1, 2)"
        ])

        let catalog = try await service.readingDivisionCatalog(divisionID: .masora)

        XCTAssertTrue(catalog.units.isEmpty)
    }

    private func makeService(extraStatements: [String]) async throws -> PerekCatalogService {
        let fixture = try AdoptionFixture(fileName: BundledContentDatabaseContracts.tanahView.fileName)
        var statements = BundledSQLiteTestData.tanahSchemaStatements
        statements.append(contentsOf: [
            "INSERT INTO tanah_sefer VALUES (1, 'בראשית', 'Genesis', 1, 2)",
            "INSERT INTO tanah_perek VALUES (1, 1, 'בראשית')",
            "INSERT INTO tanah_perek VALUES (2, 2, 'נח')"
        ])
        statements.append(contentsOf: extraStatements)
        try await fixture.writeSQLitePackage(statements: statements)
        let contentDatabase = try BundledContentDatabase(
            contract: BundledContentDatabaseContracts.tanahView,
            applicationDataDirectory: fixture.applicationDataURL,
            resourceLocator: fixture.locator,
            sourceVersion: BundledSQLiteTestData.version
        )
        return PerekCatalogService(openDatabase: {
            // Keep the temporary package owner alive for the service lifetime.
            _ = fixture
            return await contentDatabase.open()
        })
    }

    private func validMasoraFixtureStatements() -> [String] {
        [
            "INSERT INTO tanah_pasuk_segment VALUES (10, 1, 1, 'qri')",
            "INSERT INTO tanah_pasuk_segment VALUES (11, 1, 1, 'stuma')",
            "INSERT INTO tanah_pasuk_segment VALUES (12, 1, 1, 'ktiv')",
            "INSERT INTO tanah_pasuk_segment VALUES (13, 1, 1, 'qri')",
            "INSERT INTO tanah_pasuk_segment VALUES (20, 2, 1, 'ptuha')",
            "INSERT INTO tanah_pasuk_segment_value VALUES (10, 'בְּרֵאשִׁית')",
            "INSERT INTO tanah_pasuk_segment_value VALUES (12, 'כתיב')",
            "INSERT INTO tanah_pasuk_segment_value VALUES (13, 'קְרִי')",
            "INSERT INTO tanah_pasuk_segment_qri_ktiv_offset VALUES (12, 1)",
            "INSERT INTO tanah_pasuk_segment_qri_ktiv_offset VALUES (13, -1)",
            "INSERT INTO tanah_reading_unit VALUES ('masora', 3, '3', 1, 3, 'בראשית פרשה ג', 'stuma')",
            "INSERT INTO tanah_reading_unit VALUES ('masora', 1, '1', 1, 1, 'בראשית פרשה א', 'ptuha')",
            "INSERT INTO tanah_reading_unit_range VALUES "
                + "('masora', 3, 0, NULL, NULL, NULL, 1, 3, 2, 1, 4, 0)",
            "INSERT INTO tanah_reading_unit_range VALUES "
                + "('masora', 1, 0, NULL, NULL, NULL, 1, 1, NULL, 1, 2, 1)"
        ]
    }
}
