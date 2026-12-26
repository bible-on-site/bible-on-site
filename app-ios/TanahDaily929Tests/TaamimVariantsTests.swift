import Foundation
import TanahFeatureState
import TanahPlatform
import XCTest

final class TaamimVariantsTests: XCTestCase {
    func testVariantResourceMapsBothPassagesAndFallsBackOutsideExactCoordinates() {
        XCTAssertEqual(variant(70, 2, 1, .tachton), "אָֽנֹכִי֙")
        XCTAssertEqual(variant(70, 2, 1, .elyon), "אָֽנֹכִ֖י")
        XCTAssertEqual(variant(158, 6, 3, .tachton), "אֱלֹהֶ֔יךָ")
        XCTAssertEqual(variant(158, 6, 3, .elyon), "אֱלֹהֶ֑יךָ")
        XCTAssertEqual(variant(70, 2, 1, .meshulav), "קנוני")
        XCTAssertEqual(variant(69, 2, 1, .elyon), "קנוני")
        XCTAssertEqual(variant(70, 1, 1, .elyon), "קנוני")
        XCTAssertEqual(variant(70, 2, 0, .elyon), "קנוני")
        XCTAssertEqual(variant(70, 13, 3, .elyon), "קנוני")
    }

    func testLoadedPerekAndParashaUseLivePreferencesWithoutChangingCanonicalText() async throws {
        let service = try await catalogService(statements: [
            "INSERT INTO tanah_pasuk_segment VALUES (1, 70, 3, 'qri'), (2, 70, 3, 'qri'), (3, 70, 3, 'qri')",
            "INSERT INTO tanah_pasuk_segment_value VALUES (1, 'לֹא־'), (2, 'יִהְיֶה'), (3, 'לְךָ')"
        ])
        let pesukim = try await service.pesukim(perekID: 70)
        let pasuk = try XCTUnwrap(pesukim.first)
        let sections = ReadingUnitTextFactory.sections(
            for: readingUnit(pasuk: 3),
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

    func testClippedMasoraUsesRawIndexBeyondBreakAndMasksAfterVariantSelection() throws {
        let pasuk = SegmentedPerekPasuk(
            number: 13,
            segments: [
                TanahPasukSegment(type: .qri, value: "לא"),
                TanahPasukSegment(type: .qri, value: "תרצח"),
                TanahPasukSegment(type: .stuma),
                TanahPasukSegment(type: .qri, value: "לא"),
                TanahPasukSegment(type: .qri, value: "תנאף")
            ])
        let rows = MasoraUnitTextFactory.rows(
            for: readingUnit(pasuk: 13, startingAt: 3), pesukimByPerek: [70: [pasuk]]
        )
        let row = try XCTUnwrap(rows.first)
        var preferences = ShellPreferenceSnapshot(taamimMode: TaamimMode.elyon.rawValue)
        XCTAssertEqual(row.displayText(preferences: preferences), "לֹ֖א תִּנְאָֽף׃")
        XCTAssertEqual(row.text, "לא תנאף")
        XCTAssertEqual(row.clipStartIndex, 3)

        let intro = SegmentedPerekPasuk(
            number: 2,
            segments: [
                TanahPasukSegment(type: .qri, value: "אנכי"),
                TanahPasukSegment(type: .qri, value: "יהוה"),
                TanahPasukSegment(type: .qri, value: "אלהיך")
            ])
        let introRows = MasoraUnitTextFactory.rows(
            for: readingUnit(pasuk: 2), pesukimByPerek: [70: [intro]]
        )
        let introRow = try XCTUnwrap(introRows.first)
        XCTAssertEqual(introRow.displayText(preferences: preferences), "אָֽנֹכִ֖י ה' א-להיך")
        preferences.divineNameMaskingEnabled = false
        XCTAssertEqual(introRow.displayText(preferences: preferences), "אָֽנֹכִ֖י יְהֹוָ֣ה אֱלֹהֶ֑יךָ")
        XCTAssertEqual(introRow.text, "אנכי יהוה אלהיך")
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
        XCTAssertEqual(row.displayText(preferences: preferences), "אָֽנֹכִי֙ ה'")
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
    private func variant(_ perek: Int, _ pasuk: Int, _ index: Int, _ mode: TaamimMode) -> String {
        TaamimVariants.displayValue(perekID: perek, pasuk: pasuk, segmentIndex: index, canonical: "קנוני", mode: mode)
    }

    private func readingUnit(pasuk: Int, startingAt segmentIndex: Int? = nil) -> ReadingUnit {
        ReadingUnit(
            unitID: 1, slug: "yitro", seferID: 2, seferName: "שמות", order: 1, heading: "יתרו", closingBreak: nil,
            ranges: [
                ScriptureRange(
                    start: ScriptureCoordinate(perekID: 70, pasuk: pasuk, segmentIndex: segmentIndex),
                    end: ScriptureCoordinate(perekID: 70, pasuk: pasuk)
                )
            ],
            auxiliaryReadings: []
        )
    }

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
