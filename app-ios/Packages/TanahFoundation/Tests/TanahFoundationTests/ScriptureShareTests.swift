import TanahFeatureState
import XCTest

final class ScriptureShareTests: XCTestCase {
    private let pesukim = [
        PerekPasuk(number: 1, text: "אלף"),
        PerekPasuk(number: 2, text: "בית יהוה"),
        PerekPasuk(number: 3, text: "גימל"),
        PerekPasuk(number: 4, text: "דלת")
    ]

    func testSelectionURLAnchorsAtTheFirstSelectedPasukInAscendingOrder() {
        XCTAssertEqual(
            ScriptureShare.perekURL(perekID: 1, selected: [4, 2, 3], pasukCount: 31),
            "https://תנך.co.il/929/1#pasuk-2")
    }

    func testWholePerekAndEmptySelectionsCarryNoAnchor() {
        XCTAssertEqual(
            ScriptureShare.perekURL(perekID: 7, selected: [1, 2, 3, 4], pasukCount: 4),
            "https://תנך.co.il/929/7")
        XCTAssertEqual(
            ScriptureShare.perekURL(perekID: 7, selected: [], pasukCount: 4), "https://תנך.co.il/929/7")
    }

    func testCopyTextListsOnlySelectedPesukimAscendingWithoutALink() {
        XCTAssertEqual(
            ScriptureShare.copyText(
                source: "בראשית א", perekID: 1, pesukim: pesukim.reversed(), selected: [3, 1],
                preferences: ShellPreferenceSnapshot(divineNameMaskingEnabled: false)),
            "בראשית א\n\nא. אלף\nג. גימל")
    }

    func testCopyTextAppliesDivineNameMasking() {
        XCTAssertEqual(
            ScriptureShare.copyText(
                source: "בראשית א", perekID: 1, pesukim: pesukim, selected: [2],
                preferences: ShellPreferenceSnapshot(divineNameMaskingEnabled: true)),
            "בראשית א\n\nב. בית ה'")
    }

    func testSharedTextAppendsOneLink() {
        XCTAssertEqual(
            ScriptureShare.sharedText(
                source: "בראשית א", perekID: 1, pesukim: pesukim, selected: [2],
                preferences: ShellPreferenceSnapshot(divineNameMaskingEnabled: false)),
            "בראשית א\n\nב. בית יהוה\nhttps://תנך.co.il/929/1#pasuk-2")
    }

    func testEmptySelectionSharesNothing() {
        XCTAssertNil(
            ScriptureShare.sharedText(
                source: "בראשית א", perekID: 1, pesukim: pesukim, selected: [],
                preferences: ShellPreferenceSnapshot()))
    }
}
