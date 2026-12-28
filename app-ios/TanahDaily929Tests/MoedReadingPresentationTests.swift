import Foundation
import TanahFeatureState
import TanahPlatform
import XCTest

final class MoedReadingPresentationTests: XCTestCase {
    func testSectionsKeepAlternativeReadingsAndClipCanonicalRangesInCatalogueOrder() async throws {
        let unit = try await makeUnit()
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

    func testArticlesUseCatalogueIDsInOrderRatherThanPerekMembership() async throws {
        let unit = try await makeUnit()
        let snapshot = try makeStarterResponseData(
            revision: nil,
            articles: [
                StarterArticleFixture(id: 7, perekID: 1, priority: 1),
                StarterArticleFixture(id: 99, perekID: 1, priority: 1),
                StarterArticleFixture(id: 9, perekID: 30, priority: 1)
            ]
        ).starter

        XCTAssertEqual(MoedReadingPresentation.articles(for: unit, snapshot: snapshot).map(\.id), [9, 7])
        XCTAssertTrue(MoedReadingPresentation.articles(for: unit, snapshot: nil).isEmpty)
    }

    func testEmptySectionsDoNotNeedABundledDatabase() async throws {
        let unit = try await makeUnit(sectionsJSON: "[]")
        let sections = try await MoedReadingPresentation.sections(
            for: unit,
            catalogService: unavailableCatalogService,
            referenceResolver: ReadingReferenceResolver(catalog: nil)
        )
        XCTAssertTrue(sections.isEmpty)
    }

    func testMissingBundledDatabaseForValidRangesReportsUnavailable() async throws {
        let unit = try await makeUnit()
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

    private func makeUnit(sectionsJSON: String? = nil) async throws -> MoedUnit {
        let defaultSections = """
            [
              {"id":30,"label":"הפטרה לפי מנהג אשכנזים","position":2,"ranges":[
                {"id":31,"position":1,"perekIdStart":1,"pasukStart":2,"perekIdEnd":2,"pasukEnd":1}
              ]},
              {"id":10,"label":"הפטרה לפי מנהג ספרדים","position":1,"ranges":[
                {"id":12,"position":2,"perekIdStart":1,"pasukStart":1,"perekIdEnd":1,"pasukEnd":1},
                {"id":11,"position":1,"perekIdStart":1,"pasukStart":2,"perekIdEnd":2,"pasukEnd":1},
                {"id":13,"position":3,"perekIdStart":2,"pasukStart":3,"perekIdEnd":1,"pasukEnd":1}
              ]}
            ]
            """
        let json = """
            {"moadim":[{"id":50,"slug":"pesach","name":"פסח","annualOrder":3,"published":true,
            "sections":\(sectionsJSON ?? defaultSections),"articles":[{"id":9},{"id":8},{"id":7},{"id":9}]}]}
            """
        let catalog = MoadimCatalogService(
            cacheStore: MemoryJSONSnapshotStore(data: Data(json.utf8)),
            catalogueFetch: { throw OfflineShellTestError("network must not run") }
        )
        await xctAssertTrueAsync(await catalog.loadCached())
        let state = await catalog.currentState()
        return try XCTUnwrap(state.moadim.first)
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
