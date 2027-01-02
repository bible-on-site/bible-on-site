import Foundation
import TanahFeatureState
import TanahPlatform
import XCTest

final class TaamimVariantsTests: XCTestCase {
    func testLoadedPerekAndParashaUseLivePreferencesWithoutChangingCanonicalText() async throws {
        let service = try await catalogService(statements: [
            "INSERT INTO tanah_pasuk_segment VALUES (1, 70, 3, 'qri'), (2, 70, 3, 'qri'), (3, 70, 3, 'qri')",
            "INSERT INTO tanah_pasuk_segment_value VALUES (1, 'לֹא־'), (2, 'יִהְיֶה'), (3, 'לְךָ')"
        ])
        let pesukim = try await service.pesukim(perekID: 70)
        let pasuk = try XCTUnwrap(pesukim.first)
        let sections = ReadingUnitTextFactory.sections(
            for: makeTaamimReadingUnit(pasuk: 3),
            pesukimByPerek: [70: pesukim],
            referenceResolver: ReadingReferenceResolver(catalog: nil)
        )
        let row = try XCTUnwrap(sections.first?.blocks.first?.rows.first)
        var preferences = ShellPreferenceSnapshot(divineNameMaskingEnabled: false)
        XCTAssertEqual(pasuk.displayText(preferences: preferences), "לֹא־יִהְיֶה לְךָ")
        preferences.taamimMode = TaamimMode.tachton.rawValue
        XCTAssertEqual(pasuk.displayText(preferences: preferences), "לֹֽא־יִהְיֶ֥ה לְךָ֛")
        XCTAssertEqual(row.displayText(preferences: preferences), pasuk.displayText(preferences: preferences))
        preferences.taamimMode = TaamimMode.elyon.rawValue
        XCTAssertEqual(pasuk.displayText(preferences: preferences), "לֹ֣א יִהְיֶֽה־לְךָ֩")
        XCTAssertEqual(row.displayText(preferences: preferences), pasuk.displayText(preferences: preferences))
        preferences.taamimMode = 99
        XCTAssertEqual(row.displayText(preferences: preferences), "לֹא־יִהְיֶה לְךָ")
        XCTAssertEqual(pasuk.text, "לֹא־יִהְיֶה לְךָ")
        XCTAssertEqual(row.text, pasuk.text)
        XCTAssertEqual(row.number, 3)
        XCTAssertEqual(row.anchor, 1)
    }

    func testPassageLoaderFallsBackToKtivAndReturnsEmptyForMissingPassage() async throws {
        let service = try await catalogService(statements: [
            "INSERT INTO tanah_pasuk_segment VALUES (1, 158, 6, 'ktiv')",
            "INSERT INTO tanah_pasuk_segment_value VALUES (1, 'אנכי')"
        ])
        let empty = try await service.pesukim(perekID: 70)
        XCTAssertTrue(empty.isEmpty)
        let pesukim = try await service.pesukim(perekID: 158)
        let pasuk = try XCTUnwrap(pesukim.first)
        XCTAssertEqual(pasuk.displayText(preferences: ShellPreferenceSnapshot(taamimMode: 1)), "אָֽנֹכִי֙")
        XCTAssertEqual(pasuk.text, "אנכי")
    }

    func testMoedRowReformatsExistingTextWhenPreferencesChange() async throws {
        let json = """
            {"moadim":[{"id":1,"slug":"shavuot","name":"שבועות","annualOrder":1,"published":true,
            "sections":[{"id":1,"label":"קריאת התורה","position":1,"ranges":[
            {"id":1,"position":1,"perekIdStart":158,"pasukStart":6,"perekIdEnd":158,"pasukEnd":6}]}],
            "articles":[]}]}
            """
        let moadim = MoadimCatalogService(
            cacheStore: MemoryJSONSnapshotStore(data: Data(json.utf8)),
            catalogueFetch: {
                throw OfflineShellTestError("network must not run")
            })
        await xctAssertTrueAsync(await moadim.loadCached())
        let state = await moadim.currentState()
        let unit = try XCTUnwrap(state.moadim.first)
        let service = try await catalogService(statements: [
            "INSERT INTO tanah_pasuk_segment VALUES (1, 158, 6, 'qri'), (2, 158, 6, 'qri')",
            "INSERT INTO tanah_pasuk_segment_value VALUES (1, 'אנכי'), (2, 'יהוה')"
        ])
        let sections = try await MoedReadingPresentation.sections(
            for: unit, catalogService: service, referenceResolver: ReadingReferenceResolver(catalog: nil)
        )
        let row = try XCTUnwrap(sections.first?.blocks.first?.rows.first)
        var preferences = ShellPreferenceSnapshot(taamimMode: TaamimMode.tachton.rawValue)
        XCTAssertEqual(row.displayText(preferences: preferences), "אָֽנֹכִי֙ ה֣'")
        preferences.taamimMode = TaamimMode.elyon.rawValue
        preferences.divineNameMaskingEnabled = false
        XCTAssertEqual(row.displayText(preferences: preferences), "אָֽנֹכִ֖י יְהֹוָ֣ה")
        XCTAssertEqual(row.text, "אנכי יהוה")
    }

    func testPassageLoaderReportsMalformedCanonicalWords() async throws {
        let service = try await catalogService(statements: [
            "INSERT INTO tanah_pasuk_segment VALUES (1, 70, 2, 'qri')"
        ])
        do {
            _ = try await service.pesukim(perekID: 70)
            XCTFail("Expected malformed canonical passage to fail")
        } catch let error as PerekCatalogServiceError {
            XCTAssertEqual(error, .malformedPasukContent)
        }
    }
}

extension TaamimVariantsTests {
    private func catalogService(statements: [String]) async throws -> PerekCatalogService {
        let contract = BundledContentDatabaseContracts.tanahView
        let fixture = try AdoptionFixture(fileName: contract.fileName)
        try await fixture.writeSQLitePackage(statements: BundledSQLiteTestData.tanahSchemaStatements + statements)
        let database = try BundledContentDatabase(
            contract: contract, applicationDataDirectory: fixture.applicationDataURL, resourceLocator: fixture.locator,
            sourceVersion: BundledSQLiteTestData.version
        )
        return PerekCatalogService(openDatabase: {
            _ = fixture
            return await database.open()
        })
    }
}
