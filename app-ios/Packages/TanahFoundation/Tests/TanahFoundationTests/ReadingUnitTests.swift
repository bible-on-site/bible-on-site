import Foundation
import TanahCore
import TanahFeatureState
import XCTest

final class ReadingUnitPresentationTests: XCTestCase {
    func testRangeSlicingClipsEndpointsAndOpensInteriorPerakim() {
        let slices = ReadingRangeSlicing.perekSlices(
            for: makeRange(startPerek: 1, startPasuk: 3, endPerek: 3, endPasuk: 2)
        )

        XCTAssertEqual(slices.count, 3)
        XCTAssertEqual(slices[0], ReadingPerekSlice(perekID: 1, startPasuk: 3, endPasuk: Int.max))
        XCTAssertEqual(slices[1], ReadingPerekSlice(perekID: 2, startPasuk: 1, endPasuk: Int.max))
        XCTAssertEqual(slices[2], ReadingPerekSlice(perekID: 3, startPasuk: 1, endPasuk: 2))
    }

    func testRangeSlicingDropsOutOfCorpusAndReversedRanges() {
        XCTAssertTrue(
            ReadingRangeSlicing.perekSlices(
                for: makeRange(startPerek: 0, startPasuk: 1, endPerek: 1, endPasuk: 1)
            ).isEmpty
        )
        XCTAssertTrue(
            ReadingRangeSlicing.perekSlices(
                for: makeRange(startPerek: 2, startPasuk: 1, endPerek: 1, endPasuk: 2)
            ).isEmpty
        )
        XCTAssertTrue(
            ReadingRangeSlicing.perekSlices(
                for: makeRange(startPerek: 1, startPasuk: 3, endPerek: 1, endPasuk: 2)
            ).isEmpty
        )
    }

    func testCanonicalRangeValidationTreatsAMissingEndSegmentAsThePasukEnd() {
        func samePasukRange(startSegmentIndex: Int?, endSegmentIndex: Int?) -> ScriptureRange {
            ScriptureRange(
                start: ScriptureCoordinate(perekID: 1, pasuk: 1, segmentIndex: startSegmentIndex),
                end: ScriptureCoordinate(perekID: 1, pasuk: 1, segmentIndex: endSegmentIndex)
            )
        }

        XCTAssertTrue(samePasukRange(startSegmentIndex: 1, endSegmentIndex: nil).isValidCanonicalRange)
        XCTAssertTrue(samePasukRange(startSegmentIndex: nil, endSegmentIndex: 0).isValidCanonicalRange)
        XCTAssertFalse(samePasukRange(startSegmentIndex: 2, endSegmentIndex: 1).isValidCanonicalRange)
    }

    func testDistinctPerekIDsKeepFirstRangeAppearanceOrder() {
        let ids = ReadingRangeSlicing.distinctPerekIDs(
            for: [
                makeRange(startPerek: 2, startPasuk: 1, endPerek: 3, endPasuk: 2),
                makeRange(startPerek: 1, startPasuk: 1, endPerek: 2, endPasuk: 2)
            ]
        )

        XCTAssertEqual(ids, [2, 3, 1])
    }

    func testReferenceLabelsFollowDivisionReaderFormatting() {
        let resolver = ReadingReferenceResolver(catalog: makeReferenceCatalog())

        XCTAssertEqual(
            resolver.label(for: makeRange(startPerek: 1, startPasuk: 1, endPerek: 1, endPasuk: 1)),
            "בראשית א א"
        )
        XCTAssertEqual(
            resolver.label(for: makeRange(startPerek: 1, startPasuk: 1, endPerek: 1, endPasuk: 8)),
            "בראשית א א-ח"
        )
        XCTAssertEqual(
            resolver.label(for: makeRange(startPerek: 1, startPasuk: 1, endPerek: 2, endPasuk: 6)),
            "בראשית א א - ב ו"
        )
        XCTAssertEqual(
            resolver.label(for: makeRange(startPerek: 2, startPasuk: 1, endPerek: 3, endPasuk: 1)),
            "בראשית ב א - שמואל א א א"
        )
    }

    func testAdditionalPartsDoNotCollapseIntoOneSameSeferLabel() {
        let resolver = ReadingReferenceResolver(catalog: makeReferenceCatalog())

        XCTAssertEqual(
            resolver.label(for: makeRange(startPerek: 4, startPasuk: 1, endPerek: 5, endPasuk: 1)),
            "שמואל א ב א - שמואל ב א א"
        )
    }

    func testHaftaraSelectionMatchesSharedVariantsAndFallsBackToPublishedReadings() {
        func reading(_ id: String) -> AuxiliaryReading {
            AuxiliaryReading(
                ordinal: 0,
                id: id,
                label: id,
                ranges: [makeRange(startPerek: 1, startPasuk: 1, endPerek: 1, endPasuk: 1)]
            )
        }
        let ashkenazi = reading("haftara-ashkenazi")
        let shared = reading("haftara-sefaradi-temani")
        let temani = reading("haftara-temani")
        let readings = [ashkenazi, shared, temani]

        XCTAssertEqual(
            ReadingHaftaraSelection.visibleReadings(readings, custom: "temani").map(\.id),
            [shared.id, temani.id]
        )
        XCTAssertEqual(
            ReadingHaftaraSelection.visibleReadings(readings, custom: "ashkenazi").map(\.id),
            [ashkenazi.id]
        )
        XCTAssertEqual(
            ReadingHaftaraSelection.visibleReadings([ashkenazi], custom: "temani").map(\.id),
            [ashkenazi.id]
        )
        XCTAssertEqual(ReadingHaftaraSelection.normalizedCustom("unexpected"), "all")
    }

    func testTextFactoryUsesOnlyTheVisibleHaftaraCustom() {
        let fixture = makeTextFixtureUnit()
        let ashkenazi = AuxiliaryReading(
            ordinal: 1,
            id: "haftara-ashkenazi",
            label: "אשכנזים",
            ranges: [makeRange(startPerek: 3, startPasuk: 1, endPerek: 3, endPasuk: 2)]
        )
        let unit = ReadingUnit(
            unitID: fixture.unitID,
            slug: fixture.slug,
            seferID: fixture.seferID,
            seferName: fixture.seferName,
            order: fixture.order,
            heading: fixture.heading,
            closingBreak: fixture.closingBreak,
            ranges: fixture.ranges,
            auxiliaryReadings: fixture.auxiliaryReadings + [ashkenazi]
        )

        XCTAssertEqual(
            ReadingUnitTextFactory.requiredPerekIDs(for: unit, haftaraCustom: "ashkenazi"),
            [1, 2, 3]
        )
        let sections = ReadingUnitTextFactory.sections(
            for: unit,
            pesukimByPerek: [:],
            referenceResolver: ReadingReferenceResolver(catalog: nil),
            haftaraCustom: "ashkenazi"
        )
        XCTAssertEqual(sections.map(\.title), ["קריאת התורה", "הפטרה - אשכנזים"])
        let fallback = ReadingUnitTextFactory.sections(
            for: unit, pesukimByPerek: [:], referenceResolver: ReadingReferenceResolver(catalog: nil),
            haftaraCustom: "temani"
        )
        XCTAssertEqual(fallback.map(\.title), ["קריאת התורה", "הפטרה - ספרדים", "הפטרה - אשכנזים"])
    }

    func testTextFactoryClipsTorahRowsAndContinuesAnchorsIntoHaftarot() {
        let unit = makeTextFixtureUnit()
        let sections = ReadingUnitTextFactory.sections(
            for: unit,
            pesukimByPerek: [
                1: [
                    PerekPasuk(number: 1, text: "אחד"),
                    PerekPasuk(number: 2, text: "שניים"),
                    PerekPasuk(number: 3, text: "שלושה")
                ],
                2: [
                    PerekPasuk(number: 1, text: "ארבעה"),
                    PerekPasuk(number: 2, text: "חמישה"),
                    PerekPasuk(number: 3, text: "שישה")
                ]
            ],
            referenceResolver: ReadingReferenceResolver(catalog: makeReferenceCatalog())
        )

        XCTAssertEqual(sections.map(\.title), ["קריאת התורה", "הפטרה - ספרדים"])
        XCTAssertEqual(sections[0].blocks.flatMap(\.rows).map(\.number), [2, 3, 1, 2])
        XCTAssertEqual(sections[0].blocks.flatMap(\.rows).map(\.anchor), [1, 2, 3, 4])
        XCTAssertTrue(sections[0].showsPerekLabels)
        XCTAssertEqual(sections[1].blocks.flatMap(\.rows).map(\.number), [1, 2])
        XCTAssertEqual(sections[1].blocks.flatMap(\.rows).map(\.anchor), [5, 6])
        XCTAssertFalse(sections[1].showsPerekLabels)
    }

}

extension ReadingUnitPresentationTests {
    func testArticleSelectionUnionsCoveredPerakimInReadingOrder() throws {
        let snapshot = try makeStarterResponseData(
            revision: nil,
            articles: [
                StarterArticleFixture(id: 1, perekID: 1, priority: 2),
                StarterArticleFixture(id: 2, perekID: 1, priority: 1),
                StarterArticleFixture(id: 3, perekID: 2, priority: 1)
            ]
        ).starter

        let articles = ReadingUnitArticleSelection.articles(snapshot: snapshot, unit: makeTextFixtureUnit())

        XCTAssertEqual(articles.map(\.id), [2, 1, 3])
    }

    func testArticleSelectionDeduplicatesArticlesSharedByCoveredPerakim() throws {
        let snapshot = try makeStarterResponseData(
            revision: nil,
            articles: [
                StarterArticleFixture(id: 1, perekID: 1, priority: 1),
                StarterArticleFixture(id: 1, perekID: 2, priority: 1),
                StarterArticleFixture(id: 2, perekID: 2, priority: 2)
            ]
        ).starter

        let articles = ReadingUnitArticleSelection.articles(snapshot: snapshot, unit: makeTextFixtureUnit())

        XCTAssertEqual(articles.map(\.id), [1, 2])
    }

    func testCatalogDropsDuplicateUnitIDsWithoutCrashing() {
        let first = makeTextFixtureUnit()
        let duplicate = ReadingUnit(
            unitID: first.unitID,
            slug: "duplicate",
            seferID: first.seferID,
            seferName: first.seferName,
            order: first.order,
            heading: "duplicate",
            closingBreak: nil,
            ranges: first.ranges,
            auxiliaryReadings: []
        )

        let catalog = ReadingDivisionCatalog(divisionID: .parasha, units: [first, duplicate])

        XCTAssertEqual(catalog.units.map(\.heading), [first.heading])
        XCTAssertEqual(catalog.unit(first.unitID)?.heading, first.heading)
    }

    func testListGroupingPreservesFirstSeferAppearanceOrder() {
        let first = makeTextFixtureUnit()
        let second = ReadingUnit(
            unitID: 2,
            slug: "נח",
            seferID: 1,
            seferName: "בראשית",
            order: 2,
            heading: "נח",
            closingBreak: nil,
            ranges: first.ranges,
            auxiliaryReadings: []
        )
        let sections = ReadingUnitGrouping.sections(for: [first, second])

        XCTAssertEqual(sections.count, 1)
        XCTAssertEqual(sections[0].units.map(\.unitID), [1, 2])
    }

    private func makeReferenceCatalog() -> PerekCatalog {
        makePerekCatalog(entries: [
            makePerekCatalogEntry(perekID: 1, perekNumber: 1),
            makePerekCatalogEntry(perekID: 2, perekNumber: 2),
            makePerekCatalogEntry(perekID: 3, perekNumber: 1, seferID: 8, seferName: "שמואל", additional: 1),
            makePerekCatalogEntry(perekID: 4, perekNumber: 2, seferID: 8, seferName: "שמואל", additional: 1),
            makePerekCatalogEntry(perekID: 5, perekNumber: 1, seferID: 8, seferName: "שמואל", additional: 2)
        ])
    }

    private func makeTextFixtureUnit() -> ReadingUnit {
        ReadingUnit(
            unitID: 1,
            slug: "בראשית",
            seferID: 1,
            seferName: "בראשית",
            order: 1,
            heading: "בראשית",
            closingBreak: nil,
            ranges: [makeRange(startPerek: 1, startPasuk: 2, endPerek: 2, endPasuk: 2)],
            auxiliaryReadings: [
                AuxiliaryReading(
                    ordinal: 0,
                    id: "haftara-sefaradi",
                    label: "ספרדים",
                    ranges: [makeRange(startPerek: 2, startPasuk: 1, endPerek: 2, endPasuk: 2)]
                )
            ]
        )
    }
}

extension ReadingUnitPresentationTests {
    func testAliyahSelectionUsesCustomSubstitutionsAndFallsBackIndependentlyPerScheme() {
        let layers = aliyahLayers()
        XCTAssertEqual(ReadingAliyahSelection.visibleLayers(layers, custom: "all"), layers)
        XCTAssertEqual(ReadingAliyahSelection.visibleLayers(layers, custom: "invalid"), layers)
        XCTAssertEqual(ReadingAliyahSelection.visibleLayers(layers, custom: "חב\"ד"), [layers[1], layers[2]])
        XCTAssertEqual(ReadingAliyahSelection.visibleLayers(layers, custom: "אשכנז"), [layers[0], layers[2]])
        XCTAssertTrue(ReadingAliyahSelection.visibleLayers([], custom: "חב\"ד").isEmpty)
    }

    func testAliyahMarkersMergeCoincidentTagsAndDoNotMovePasukAnchors() {
        let unit = ReadingUnit(
            unitID: 1, slug: "בראשית", seferID: 1, seferName: "בראשית", order: 1, heading: "בראשית",
            closingBreak: nil, ranges: [makeRange(startPerek: 1, startPasuk: 1, endPerek: 1, endPasuk: 3)],
            auxiliaryReadings: [], aliyahLayers: aliyahLayers()
        )
        func rows(custom: String) -> [ReadingUnitPasukRow] {
            ReadingUnitTextFactory.sections(
                for: unit, pesukimByPerek: [1: (1...3).map { PerekPasuk(number: $0, text: "פסוק") }],
                referenceResolver: ReadingReferenceResolver(catalog: nil), aliyahCustom: custom
            ).flatMap(\.blocks).flatMap(\.rows)
        }
        let all = rows(custom: "all")
        let chabad = rows(custom: "חב\"ד")
        XCTAssertEqual(all.map(\.aliyahMarkers), [["ראשון · שבת + חול"], ["שני · שבת"], ["שני · מנהג חב\"ד · שבת"]])
        XCTAssertEqual(
            chabad.map(\.aliyahMarkers),
            [
                ["ראשון · מנהג חב\"ד · שבת + חול"], [], ["שני · מנהג חב\"ד · שבת"]
            ])
        XCTAssertEqual(all.map(\.anchor), [1, 2, 3])
        XCTAssertEqual(chabad.map(\.anchor), all.map(\.anchor))
    }

    private func aliyahLayers() -> [AliyahLayer] {
        func layer(scheme: String, custom: String? = nil, second: Int? = nil) -> AliyahLayer {
            var boundaries = [
                AliyahBoundary(ordinal: 1, role: "regular", label: "ראשון", start: .init(perekID: 1, pasuk: 1))
            ]
            if let second {
                boundaries.append(
                    AliyahBoundary(ordinal: 2, role: "regular", label: "שני", start: .init(perekID: 1, pasuk: second))
                )
            }
            return AliyahLayer(
                readingID: "Bereshit", schemeID: scheme, schemeLabel: scheme, customID: custom, boundaries: boundaries
            )
        }
        return [
            layer(scheme: "שבת", second: 2),
            layer(scheme: "שבת", custom: "חב\"ד", second: 3),
            layer(scheme: "חול")
        ]
    }
}
