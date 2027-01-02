import TanahFeatureState
import XCTest

final class NiqqudFeatureMergerTests: XCTestCase {
    func testNeutralTextMergesIntoOneUnionFeatureRun() {
        let merged = NiqqudFeatureMerger.merge(text: "אְבּ גּ", features: [0: 1, 1: 2, 3: 2])

        XCTAssertEqual(merged, [0: 3, 1: 3, 2: 3, 3: 3])
    }

    func testOrdinaryShevaInTheGapBlocksShevaFeatureMerging() {
        let features: [Int: UInt8] = [0: 1, 2: 1]

        XCTAssertEqual(NiqqudFeatureMerger.merge(text: "אְבְגְ", features: features), features)
    }

    func testOrdinaryDageshInTheGapBlocksDageshFeatureMerging() {
        let features: [Int: UInt8] = [0: 2, 2: 2]

        XCTAssertEqual(NiqqudFeatureMerger.merge(text: "אּבּגּ", features: features), features)
    }

    func testUnpairedPashtaInTheGapBlocksPashtaFeatureMerging() {
        let features: [Int: UInt8] = [0: 4, 2: 4]

        XCTAssertEqual(NiqqudFeatureMerger.merge(text: "א֙ב֙ג֙", features: features), features)
    }

    func testOtherSensitiveMarksInsideAnAnnotatedClusterBlockTheUnion() {
        let features: [Int: UInt8] = [0: 1, 1: 2]

        XCTAssertEqual(NiqqudFeatureMerger.merge(text: "אְּבְּ", features: features), features)
    }

    func testMalformedFeatureOffsetsAndBitsRemainUnchanged() {
        for features in [[0: 8, 1: 1], [0: 1, 2: 2], [-1: 1, 0: 2]] as [[Int: UInt8]] {
            XCTAssertEqual(NiqqudFeatureMerger.merge(text: "אב", features: features), features)
        }
    }
}
