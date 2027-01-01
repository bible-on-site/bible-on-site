import Foundation
import XCTest

@testable import TanahFeatureState

final class TorahScrollLayoutTests: XCTestCase {
    func testFirstColumnFollowsTheScrollRowsAndSpelling() throws {
        let layout = try TorahScrollLayout.bundled()
        let unit = makeUnit(start: .init(perekID: 1, pasuk: 1), end: .init(perekID: 1, pasuk: 2))
        let columns = layout.columns(for: unit, pesukimByPerek: [1: Self.opening])

        XCTAssertEqual(columns.map(\.number), [1])
        let rows = try XCTUnwrap(columns.first).rows
        XCTAssertEqual(rows.count, TorahScrollLayout.rowsPerColumn)
        XCTAssertEqual(
            rows[0].blocks.first?.map(\.written), ["בראשית", "ברא", "אלהים", "את", "השמים", "ואת", "הארץ"])
        XCTAssertEqual(rows[0].blocks.first?.first?.special?.form, .large)
        XCTAssertEqual(rows[0].blocks.first?.first?.special?.letter, 0)
        XCTAssertEqual(rows[0].pesukim.map(\.pasuk), [1])
        XCTAssertEqual(rows[0].aliyot, ["ראשון"])
        XCTAssertTrue(rows[0].blocks.joined().allSatisfy(\.inUnit))
        XCTAssertGreaterThanOrEqual(try XCTUnwrap(columns.first).width, 19.5)
    }

    func testWrittenSideHonoursDivineNameMasking() throws {
        let layout = try TorahScrollLayout.bundled()
        let unit = makeUnit(start: .init(perekID: 1, pasuk: 1), end: .init(perekID: 1, pasuk: 1))
        let columns = layout.columns(for: unit, pesukimByPerek: [1: Self.opening])
        let name = try XCTUnwrap(columns.first?.rows[0].blocks.first?[2])

        XCTAssertEqual(name.displayWritten(preferences: .init(divineNameMaskingEnabled: true)), "א-להים")
        XCTAssertEqual(name.displayWritten(preferences: .init(divineNameMaskingEnabled: false)), "אלהים")
        XCTAssertEqual(name.displayPointed(preferences: .init(divineNameMaskingEnabled: false)), "אֱלֹהִ֑ים")
    }

    func testKtivIsWrittenAndItsQriIsReadOnce() throws {
        // בראשית יד ב: צביים is written, צבויים is read.
        let layout = try TorahScrollLayout.bundled()
        var segments = (0..<21).map { _ in TanahPasukSegment(type: .qri, value: "מֶ֣לֶךְ") }
        segments[15] = TanahPasukSegment(type: .ktiv, value: "צביים", pairedOffset: 1)
        segments[16] = TanahPasukSegment(type: .qri, value: "צְבוֹיִ֔ים", pairedOffset: -1)
        let unit = makeUnit(start: .init(perekID: 14, pasuk: 2), end: .init(perekID: 14, pasuk: 2))
        let columns = layout.columns(
            for: unit, pesukimByPerek: [14: [SegmentedPerekPasuk(number: 2, segments: segments)]])
        let words = columns.flatMap(\.rows).flatMap { $0.blocks.joined() }

        XCTAssertEqual(words.map(\.segmentIndex), Array(0..<16) + Array(17..<21))
        XCTAssertEqual(words.first { $0.segmentIndex == 15 }?.written, "צביים")
        XCTAssertEqual(words.first { $0.segmentIndex == 15 }?.pointed, "צְבוֹיִ֔ים")
    }

    func testPointedReadingKeepsThePairedQriCoordinateForBothCantillations() throws {
        let layout = try TorahScrollLayout.bundled()
        let unit = makeUnit(start: .init(perekID: 70, pasuk: 3), end: .init(perekID: 70, pasuk: 3))
        let paired = SegmentedPerekPasuk(
            number: 3,
            segments: [
                TanahPasukSegment(type: .ktiv, value: "יהיה", pairedOffset: 1),
                TanahPasukSegment(type: .qri, value: "יִהְיֶֽה־", pairedOffset: -1)
            ])
        let columns = layout.columns(for: unit, pesukimByPerek: [70: [paired]])
        let word = try XCTUnwrap(columns.flatMap(\.rows).flatMap { $0.blocks.joined() }.first)
        var preferences = ShellPreferenceSnapshot(taamimMode: TaamimMode.tachton.rawValue)
        XCTAssertEqual(word.pointedReading(preferences: preferences).text, "יִהְיֶ֥ה")
        preferences.taamimMode = TaamimMode.elyon.rawValue
        XCTAssertEqual(word.displayPointed(preferences: preferences), "יִהְיֶֽה־")
        XCTAssertEqual(word.displayWritten(preferences: preferences), "יהיה")
    }

    func testPointedWordRetainsStylisticSetsWhileTheWrittenSideUsesScrollSpelling() {
        let original = "תָבֹ֙אוּ֙"
        let display = PasukDisplayText(perekID: 115) { _ in
            NiqqudReading.apply("f7650404@Bֹ֨", to: original)
        }
        let word = TorahScrollWord(
            perekID: 115, pasuk: 2, segmentIndex: 7, pointed: original, display: display,
            written: "תבאו", special: nil, inUnit: false)
        let preferences = ShellPreferenceSnapshot(divineNameMaskingEnabled: true)
        let reading = word.pointedReading(preferences: preferences)
        XCTAssertEqual(reading.features, [1: 4, 3: 4])
        XCTAssertEqual(reading.text, "תָבֹ֨אוּ֙")
        XCTAssertEqual(word.displayPointed(preferences: preferences), reading.text)
        XCTAssertEqual(word.displayWritten(preferences: preferences), "תבאו")
        XCTAssertEqual(word.pointed, original)
    }

    func testWholeTorahReachesEveryColumn() throws {
        let layout = try TorahScrollLayout.bundled()
        let torah = makeUnit(start: .init(perekID: 1, pasuk: 1), end: .init(perekID: 187, pasuk: 12))
        let columns = layout.columns(for: torah, pesukimByPerek: [:])

        XCTAssertEqual(columns.map(\.number), Array(1...TorahScrollLayout.columnCount))
        XCTAssertTrue(columns.allSatisfy { $0.rows.count == TorahScrollLayout.rowsPerColumn })
        XCTAssertEqual(layout.requiredPerekIDs(for: torah), Array(1...187))
        // The Song of the Sea is written in rows of three groups.
        XCTAssertTrue(columns[77].rows.contains { $0.blocks.count == 3 })
        // Four blank rows part each two sefarim, and one lies on either side of each song.
        XCTAssertEqual(columns.flatMap(\.rows).filter(\.blocks.isEmpty).count, 4 * 4 + 2 * 2)
        XCTAssertEqual(columns.flatMap(\.rows).filter(\.isOpen).count, 290)
    }

    func testRequiredPerakimCoverTheWholeColumns() throws {
        let layout = try TorahScrollLayout.bundled()
        let noah = makeUnit(start: .init(perekID: 6, pasuk: 9), end: .init(perekID: 11, pasuk: 32))

        XCTAssertEqual(layout.columns(for: noah, pesukimByPerek: [:]).map(\.number), Array(6...12))
        XCTAssertEqual(layout.requiredPerekIDs(for: noah).first, 5)
    }

    func testResourceMatchesTheWebsiteLayout() throws {
        var root = URL(fileURLWithPath: #filePath)
        for _ in 0..<6 { root.deleteLastPathComponent() }
        let website = root.appendingPathComponent("web/bible-on-site/src/data/parasha/torah-scroll-layout.json")
        let bundled = root.appendingPathComponent(
            "app-ios/Packages/TanahFoundation/Sources/TanahFeatureState/Resources/torah-scroll-layout.json")
        try XCTSkipUnless(FileManager.default.fileExists(atPath: website.path), "The website layout is not checked out")

        XCTAssertEqual(try Data(contentsOf: bundled), try Data(contentsOf: website))
    }

    private static let opening = [
        SegmentedPerekPasuk(
            number: 1,
            segments: ["בְּרֵאשִׁ֖ית", "בָּרָ֣א", "אֱלֹהִ֑ים", "אֵ֥ת", "הַשָּׁמַ֖יִם", "וְאֵ֥ת", "הָאָֽרֶץ׃"]
                .map { TanahPasukSegment(type: .qri, value: $0) }
        )
    ]

    private func makeUnit(start: ScriptureCoordinate, end: ScriptureCoordinate) -> ReadingUnit {
        ReadingUnit(
            unitID: 1, slug: "x", seferID: 1, seferName: "בראשית", order: 1, heading: "x", closingBreak: nil,
            ranges: [ScriptureRange(start: start, end: end)], auxiliaryReadings: [],
            aliyahLayers: [
                AliyahLayer(
                    readingID: "x", schemeID: "shabbat", schemeLabel: "שבת",
                    boundaries: [AliyahBoundary(ordinal: 1, role: "aliyah", label: "ראשון", start: start)]
                )
            ]
        )
    }
}
