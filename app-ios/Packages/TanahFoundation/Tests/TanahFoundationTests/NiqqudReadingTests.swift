import Foundation
import XCTest

@testable import TanahFeatureState

final class NiqqudReadingTests: XCTestCase {
    func testOrdinaryTextAndDisplayFeaturesRemainSeparate() {
        let reading = NiqqudReading.apply("e3c11@Bָֽ", to: "וְאָמַרְתָּ֣")
        XCTAssertEqual(reading.text, "וְאָֽמַרְתָּ֣")
        XCTAssertEqual(reading.features, [0: 1])
        XCTAssertEqual(NiqqudReading.apply("45cc03", to: "הַשְּׁבִיעִ֗ת").features, [1: 3])
        XCTAssertEqual(NiqqudReading.apply("13910002@Aַֽ", to: "הַחֲמִשִּׁים֙").text, "הַֽחֲמִשִּׁים֙")
        let pair = NiqqudReading.apply("f7650404@Bֹ֨", to: "תָבֹ֙אוּ֙")
        XCTAssertEqual(pair.text, "תָבֹ֨אוּ֙")
        XCTAssertEqual(pair.features, [1: 4, 3: 4])
    }

    func testStaleAndMalformedInstructionsPreserveTheWord() {
        let word = "וְאָמַרְתָּ֣"
        for token in ["", "ffff1", "e3c1@", "e3c1x", "e3c11@Aב", "e3c1@Zְ", "e3c1@AְAְ", "e3c1111111"] {
            XCTAssertEqual(NiqqudReading.apply(token, to: word), NiqqudReading(word))
        }
        XCTAssertEqual(NiqqudReading.apply("e3c11@Bָֽ", to: word + "־").text, word + "־")
        XCTAssertTrue(NiqqudReading.apply("dd0b04", to: "אַתָּ֨ה").features.isEmpty)
        XCTAssertTrue(NiqqudReading.apply("e3c12", to: word).features.isEmpty)
    }

    func testExplicitMelodyStillAppliesToKetivFallback() {
        let selected = TaamimVariants.reading(
            perekID: 158, pasuk: 6, segmentIndex: 1, canonical: "אנכי", mode: .tachton, qri: false)
        XCTAssertEqual(selected.text, "אָֽנֹכִי֙")
        let original = TaamimVariants.reading(
            perekID: 158, pasuk: 6, segmentIndex: 1, canonical: "אנכי", mode: .meshulav, qri: false)
        XCTAssertEqual(original, NiqqudReading("אנכי"))
    }

    func testMaskingRebasesFeaturesAfterAShortenedName() {
        var row = NiqqudReading("יְהֹוָה ")
        row.append(NiqqudReading.apply("e3c11@Bָֽ", to: "וְאָמַרְתָּ֣"))
        let masked = row.masked(enabled: true, verse: nil)
        XCTAssertTrue(masked.text.hasSuffix(" וְאָֽמַרְתָּ֣"))
        XCTAssertEqual(masked.features, [masked.text.count - 5: 1])
    }
}
