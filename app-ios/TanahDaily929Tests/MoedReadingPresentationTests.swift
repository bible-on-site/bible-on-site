import Foundation
import TanahFeatureState
import TanahPlatform
import XCTest

final class MoedReadingPresentationTests: XCTestCase {
    func testSectionsKeepAlternativeReadingsAndClipCanonicalRangesInCatalogueOrder() async throws {
        let unit = try await makeMoedReadingUnit()
        let database = try await makeCatalogService()
        let sections = try await MoedReadingPresentation.sections(
            for: unit,
            catalogService: database,
            referenceResolver: ReadingReferenceResolver(catalog: nil)
        )

        XCTAssertEqual(sections.map(\.id), ["moed-10", "moed-30"])
        XCTAssertEqual(sections.map(\.title), ["הפטרה לפי מנהג ספרדים", "הפטרה לפי מנהג אשכנזים"])
        let first = sections[0].blocks.flatMap(\.rows)
        XCTAssertEqual(first.map(\.perekID), [1, 1, 2, 1])
        XCTAssertEqual(first.map(\.number), [2, 3, 1, 1])
        XCTAssertEqual(first.map(\.text), ["על־פני", "שלושה", "ארבעה", "אחד"])
        XCTAssertEqual(first.map(\.anchor), [1, 2, 3, 4])
        let second = sections[1].blocks.flatMap(\.rows)
        XCTAssertEqual(second.map(\.number), [2, 3, 1])
        XCTAssertEqual(second.map(\.anchor), [5, 6, 7])
    }

    func testEmptySectionsDoNotNeedABundledDatabase() async throws {
        let unit = try await makeMoedReadingUnit(sectionsJSON: "[]")
        let sections = try await MoedReadingPresentation.sections(
            for: unit,
            catalogService: unavailableCatalogService,
            referenceResolver: ReadingReferenceResolver(catalog: nil)
        )
        XCTAssertTrue(sections.isEmpty)
    }

    func testMissingBundledDatabaseForValidRangesReportsUnavailable() async throws {
        let unit = try await makeMoedReadingUnit()
        do {
            _ = try await MoedReadingPresentation.sections(
                for: unit,
                catalogService: unavailableCatalogService,
                referenceResolver: ReadingReferenceResolver(catalog: nil)
            )
            XCTFail("Expected unavailable bundled content")
        } catch let error as PerekCatalogServiceError {
            XCTAssertEqual(error, .contentUnavailable(.packagedSourceUnavailable))
        }
    }

    private var unavailableCatalogService: PerekCatalogService {
        PerekCatalogService(openDatabase: {
            .unavailable(reason: .packagedSourceUnavailable, detail: "test")
        })
    }

    private func makeCatalogService() async throws -> PerekCatalogService {
        let fixture = try AdoptionFixture(fileName: BundledContentDatabaseContracts.tanahView.fileName)
        let statements = [
            "INSERT INTO tanah_pasuk_segment VALUES (1, 1, 1, 'qri'), (2, 1, 2, 'qri'), (3, 1, 3, 'qri')",
            "INSERT INTO tanah_pasuk_segment VALUES (4, 2, 1, 'qri'), (5, 2, 2, 'qri')",
            "INSERT INTO tanah_pasuk_segment_value VALUES (1, 'אחד'), (2, 'על־פני'), (3, 'שלושה')",
            "INSERT INTO tanah_pasuk_segment_value VALUES (4, 'ארבעה'), (5, 'חמישה')"
        ]
        try await fixture.writeSQLitePackage(statements: BundledSQLiteTestData.tanahSchemaStatements + statements)
        let database = try BundledContentDatabase(
            contract: BundledContentDatabaseContracts.tanahView,
            applicationDataDirectory: fixture.applicationDataURL,
            resourceLocator: fixture.locator,
            sourceVersion: BundledSQLiteTestData.version
        )
        return PerekCatalogService(openDatabase: {
            _ = fixture
            return await database.open()
        })
    }
}
