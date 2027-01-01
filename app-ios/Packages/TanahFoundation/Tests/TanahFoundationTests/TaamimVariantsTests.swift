import Foundation
import TanahFeatureState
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
            for: makeTaamimReadingUnit(pasuk: 13, startingAt: 3), pesukimByPerek: [70: [pasuk]]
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
            for: makeTaamimReadingUnit(pasuk: 2), pesukimByPerek: [70: [intro]]
        )
        let introRow = try XCTUnwrap(introRows.first)
        preferences.taamimMode = TaamimMode.tachton.rawValue
        XCTAssertEqual(introRow.displayText(preferences: preferences), "אָֽנֹכִי֙ ה֣' אֱ-לֹהֶ֔יךָ")
        preferences.taamimMode = TaamimMode.elyon.rawValue
        XCTAssertEqual(introRow.displayText(preferences: preferences), "אָֽנֹכִ֖י ה֣' אֱ-לֹהֶ֑יךָ")
        preferences.divineNameMaskingEnabled = false
        XCTAssertEqual(introRow.displayText(preferences: preferences), "אָֽנֹכִ֖י יְהֹוָ֣ה אֱלֹהֶ֑יךָ")
        XCTAssertEqual(introRow.text, "אנכי יהוה אלהיך")
    }

    func testMasoraSpacingFollowsTheSelectedMelody() throws {
        let pasuk = SegmentedPerekPasuk(
            number: 3,
            segments: [
                TanahPasukSegment(type: .qri, value: "לֹא־"),
                TanahPasukSegment(type: .qri, value: "יִהְיֶֽה־"),
                TanahPasukSegment(type: .qri, value: "לְךָ")
            ])
        let rows = MasoraUnitTextFactory.rows(
            for: makeTaamimReadingUnit(pasuk: 3), pesukimByPerek: [70: [pasuk]]
        )
        let row = try XCTUnwrap(rows.first)
        var preferences = ShellPreferenceSnapshot(taamimMode: TaamimMode.tachton.rawValue)
        XCTAssertEqual(row.displayText(preferences: preferences), "לֹֽא־יִהְיֶ֥ה לְךָ֛")
        preferences.taamimMode = TaamimMode.elyon.rawValue
        XCTAssertEqual(row.displayText(preferences: preferences), "לֹ֣א יִהְיֶֽה־לְךָ֩")
    }

    private func variant(_ perek: Int, _ pasuk: Int, _ index: Int, _ mode: TaamimMode) -> String {
        TaamimVariants.displayValue(perekID: perek, pasuk: pasuk, segmentIndex: index, canonical: "קנוני", mode: mode)
    }
}
