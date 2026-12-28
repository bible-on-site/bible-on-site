import Foundation
import TanahFeatureState
import XCTest

final class MasoraReadingTests: XCTestCase {
    func testMissingEndSegmentMeansCanonicalPasukTailInSamePasukRange() {
        let range = makeRange(
            startPerek: 70,
            startPasuk: 13,
            endPerek: 70,
            endPasuk: 13,
            startSegmentIndex: 9
        )

        XCTAssertTrue(range.isValidCanonicalRange)
        XCTAssertEqual(
            ReadingRangeSlicing.perekSlices(for: range),
            [ReadingPerekSlice(perekID: 70, startPasuk: 13, endPasuk: 13, startSegmentIndex: 9)]
        )
    }

    func testRangeSlicingCarriesSegmentBoundsOnlyOnBoundaryPerakim() {
        let slices = ReadingRangeSlicing.perekSlices(
            for: makeRange(
                startPerek: 1,
                startPasuk: 5,
                endPerek: 3,
                endPasuk: 2,
                startSegmentIndex: 2,
                endSegmentIndex: 4
            )
        )

        XCTAssertEqual(
            slices,
            [
                ReadingPerekSlice(
                    perekID: 1,
                    startPasuk: 5,
                    endPasuk: Int.max,
                    startSegmentIndex: 2
                ),
                ReadingPerekSlice(perekID: 2, startPasuk: 1, endPasuk: Int.max),
                ReadingPerekSlice(perekID: 3, startPasuk: 1, endPasuk: 2, endSegmentIndex: 4)
            ]
        )
    }

    func testRowsClipDividedPasukIntoSequentialMasoraUnits() {
        let pasuk = commandmentPasuk()
        let rowsByUnit = [153, 154, 155, 156].map { unitID in
            MasoraUnitTextFactory.rows(
                for: dividedCommandmentUnit(unitID: unitID),
                pesukimByPerek: [70: [pasuk]]
            )
        }

        XCTAssertEqual(rowsByUnit.map { $0.count }, [1, 1, 1, 1])
        XCTAssertEqual(rowsByUnit[0][0].text, "לא תרצח {ס}")
        XCTAssertEqual(rowsByUnit[0][0].positionMarker, "א (סיום)")
        XCTAssertEqual(rowsByUnit[1][0].text, "לא תנאף {ס}")
        XCTAssertEqual(rowsByUnit[1][0].positionMarker, "א (קטע)")
        XCTAssertEqual(rowsByUnit[2][0].text, "לא תגנב {ס}")
        XCTAssertEqual(rowsByUnit[2][0].positionMarker, "א (קטע)")
        XCTAssertEqual(rowsByUnit[3][0].text, "לא תענה ברעך עד שקר {ס}")
        XCTAssertEqual(rowsByUnit[3][0].positionMarker, "א (התחלה)")
        XCTAssertEqual(rowsByUnit[3][0].clipStartIndex, 9)
        XCTAssertEqual(rowsByUnit[3][0].clipEndIndex, 14)
        XCTAssertEqual(rowsByUnit[3][0].perekID, 70)
        XCTAssertEqual(rowsByUnit[3][0].pasukNumber, 13)
    }

    func testRowsRenderInteriorPerakimWholeAndKeepContinuousUnitPositions() {
        let unit = makeMasoraUnit(
            unitID: 20,
            ranges: [
                makeRange(
                    startPerek: 1,
                    startPasuk: 1,
                    endPerek: 2,
                    endPasuk: 2,
                    startSegmentIndex: 1,
                    endSegmentIndex: 0
                )
            ]
        )
        let rows = MasoraUnitTextFactory.rows(
            for: unit,
            pesukimByPerek: [
                1: [
                    SegmentedPerekPasuk(number: 1, segments: segments("אחד", "שניים", "שלושה")),
                    SegmentedPerekPasuk(number: 2, segments: segments("ארבעה"))
                ],
                2: [
                    SegmentedPerekPasuk(number: 1, segments: segments("חמישה")),
                    SegmentedPerekPasuk(number: 2, segments: segments("שישה", "שבעה"))
                ]
            ]
        )

        XCTAssertEqual(rows.map(\.text), ["שניים שלושה", "ארבעה", "חמישה", "שישה"])
        XCTAssertEqual(rows.map(\.position), [1, 2, 3, 4])
        XCTAssertEqual(rows.map(\.anchor), [1, 2, 3, 4])
        XCTAssertEqual(rows.map(\.positionMarker), ["א (התחלה)", "ב", "ג", "ד (סיום)"])
        XCTAssertEqual(rows.map(\.pasukNumber), [1, 2, 1, 2])
    }

    func testRowsRenderPairedQriAfterItsKtivWithoutReorderingSegments() {
        let unit = makeMasoraUnit(
            unitID: 30,
            ranges: [makeRange(startPerek: 8, startPasuk: 17, endPerek: 8, endPasuk: 17)]
        )
        let rows = MasoraUnitTextFactory.rows(
            for: unit,
            pesukimByPerek: [
                8: [
                    SegmentedPerekPasuk(
                        number: 17,
                        segments: [
                            TanahPasukSegment(type: .qri, value: "כל"),
                            TanahPasukSegment(type: .ktiv, value: "הוצא", pairedOffset: 1),
                            TanahPasukSegment(type: .qri, value: "היצא", pairedOffset: -1)
                        ]
                    )
                ]
            ]
        )

        XCTAssertEqual(rows.map(\.text), ["כל הוצא (קְרִי: היצא)"])
        XCTAssertEqual(rows.first?.clipStartIndex, 0)
        XCTAssertEqual(rows.first?.clipEndIndex, 2)
    }

    func testRowsSuppressSeparatorAfterPairedQriMaqaf() {
        let unit = makeMasoraUnit(
            unitID: 31,
            ranges: [makeRange(startPerek: 54, startPasuk: 2, endPerek: 54, endPasuk: 2)]
        )
        let rows = MasoraUnitTextFactory.rows(
            for: unit,
            pesukimByPerek: [
                54: [
                    SegmentedPerekPasuk(
                        number: 2,
                        segments: [
                            TanahPasukSegment(type: .ktiv, value: "מזה", pairedOffset: 1),
                            TanahPasukSegment(type: .qri, value: "מַה־", pairedOffset: -1),
                            TanahPasukSegment(type: .qri, value: "זֶּה", pairedOffset: -2)
                        ]
                    )
                ]
            ]
        )

        XCTAssertEqual(rows.map(\.text), ["מזה (קְרִי: מַה־)(קְרִי: זֶּה)"])
    }

    func testRowsDoNotFabricateContentForMissingOrOutOfRangeClips() {
        let missingPerekUnit = makeMasoraUnit(
            unitID: 40,
            ranges: [makeRange(startPerek: 2, startPasuk: 1, endPerek: 2, endPasuk: 1)]
        )
        XCTAssertTrue(MasoraUnitTextFactory.rows(for: missingPerekUnit, pesukimByPerek: [:]).isEmpty)

        let outOfRangeUnit = makeMasoraUnit(
            unitID: 41,
            ranges: [
                makeRange(
                    startPerek: 1,
                    startPasuk: 1,
                    endPerek: 1,
                    endPasuk: 1,
                    startSegmentIndex: 99,
                    endSegmentIndex: 99
                )
            ]
        )
        let rows = MasoraUnitTextFactory.rows(
            for: outOfRangeUnit,
            pesukimByPerek: [1: [SegmentedPerekPasuk(number: 1, segments: segments("אחד"))]]
        )
        XCTAssertTrue(rows.isEmpty)

        let endOutOfRangeUnit = makeMasoraUnit(
            unitID: 42,
            ranges: [
                makeRange(
                    startPerek: 1,
                    startPasuk: 1,
                    endPerek: 1,
                    endPasuk: 1,
                    endSegmentIndex: 99
                )
            ]
        )
        XCTAssertTrue(
            MasoraUnitTextFactory.rows(
                for: endOutOfRangeUnit,
                pesukimByPerek: [1: [SegmentedPerekPasuk(number: 1, segments: segments("אחד"))]]
            ).isEmpty
        )
    }

}

extension MasoraReadingTests {
    func testCatalogPasukAddressResolutionKeepsEarlierBoundaryOwner() {
        let first = makeMasoraUnit(
            unitID: 153,
            ranges: [makeRange(startPerek: 70, startPasuk: 13, endPerek: 70, endPasuk: 13, endSegmentIndex: 2)]
        )
        let second = makeMasoraUnit(
            unitID: 154,
            ranges: [
                makeRange(
                    startPerek: 70,
                    startPasuk: 13,
                    endPerek: 70,
                    endPasuk: 13,
                    startSegmentIndex: 3,
                    endSegmentIndex: 5
                )
            ]
        )
        let catalog = ReadingDivisionCatalog(divisionID: .masora, units: [first, second])

        XCTAssertEqual(catalog.unitContainingPasuk(perekID: 70, pasuk: 13)?.unitID, 153)
        XCTAssertNil(catalog.unitContainingPasuk(perekID: 70, pasuk: 12))
    }

    func testCatalogPasukAddressResolutionUsesSparsePerekBuckets() {
        let sparseUnit = makeMasoraUnit(
            unitID: 90,
            ranges: [makeRange(startPerek: 3, startPasuk: 2, endPerek: 5, endPasuk: 1)]
        )
        let catalog = ReadingDivisionCatalog(divisionID: .masora, units: [sparseUnit])

        XCTAssertNil(catalog.unitContainingPasuk(perekID: 3, pasuk: 1))
        XCTAssertEqual(catalog.unitContainingPasuk(perekID: 3, pasuk: 2)?.unitID, 90)
        XCTAssertEqual(catalog.unitContainingPasuk(perekID: 4, pasuk: 1)?.unitID, 90)
        XCTAssertEqual(catalog.unitContainingPasuk(perekID: 5, pasuk: 1)?.unitID, 90)
        XCTAssertNil(catalog.unitContainingPasuk(perekID: 5, pasuk: 2))
    }
}

extension MasoraReadingTests {
    private func commandmentPasuk() -> SegmentedPerekPasuk {
        SegmentedPerekPasuk(
            number: 13,
            segments: [
                TanahPasukSegment(type: .qri, value: "לא"),
                TanahPasukSegment(type: .qri, value: "תרצח"),
                TanahPasukSegment(type: .stuma),
                TanahPasukSegment(type: .qri, value: "לא"),
                TanahPasukSegment(type: .qri, value: "תנאף"),
                TanahPasukSegment(type: .stuma),
                TanahPasukSegment(type: .qri, value: "לא"),
                TanahPasukSegment(type: .qri, value: "תגנב"),
                TanahPasukSegment(type: .stuma),
                TanahPasukSegment(type: .qri, value: "לא"),
                TanahPasukSegment(type: .qri, value: "תענה"),
                TanahPasukSegment(type: .qri, value: "ברעך"),
                TanahPasukSegment(type: .qri, value: "עד"),
                TanahPasukSegment(type: .qri, value: "שקר"),
                TanahPasukSegment(type: .stuma)
            ]
        )
    }

    private func dividedCommandmentUnit(unitID: Int) -> ReadingUnit {
        let bounds: (start: Int?, end: Int?)
        switch unitID {
        case 153:
            bounds = (nil, 2)
        case 154:
            bounds = (3, 5)
        case 155:
            bounds = (6, 8)
        default:
            bounds = (9, 14)
        }
        return makeMasoraUnit(
            unitID: unitID,
            ranges: [
                makeRange(
                    startPerek: 70,
                    startPasuk: 13,
                    endPerek: 70,
                    endPasuk: 13,
                    startSegmentIndex: bounds.start,
                    endSegmentIndex: bounds.end
                )
            ]
        )
    }

    private func makeMasoraUnit(unitID: Int, ranges: [ScriptureRange]) -> ReadingUnit {
        ReadingUnit(
            unitID: unitID,
            slug: String(unitID),
            seferID: 1,
            seferName: "בראשית",
            order: unitID,
            heading: "בראשית פרשה \(HebrewNumerals.letters(for: unitID))",
            closingBreak: .stuma,
            ranges: ranges,
            auxiliaryReadings: []
        )
    }

    private func segments(_ words: String...) -> [TanahPasukSegment] {
        words.map { TanahPasukSegment(type: .qri, value: $0) }
    }
}
