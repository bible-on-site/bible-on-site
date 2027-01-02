import CoreText
import TanahFeatureState
import UIKit
import XCTest

final class NiqqudFeatureRenderingTests: XCTestCase {
    @MainActor
    func testMergedFeatureRunsRenderIdenticallyToFragmentedRuns() throws {
        for (text, features) in [
            ("וְ לחם בָּ", [0: 1, 6: 2]),
            ("תָבֹ֨אוּ֙", [1: 4, 3: 4])
        ] as [(String, [Int: UInt8])] {
            let merged = NiqqudFeatureMerger.merge(text: text, features: features)
            XCTAssertNotEqual(merged, features)
            let fragmented = try renderedData(attributedScripture(text: text, features: features))
            let coalesced = try renderedData(attributedScripture(text: text, features: merged))
            XCTAssertEqual(coalesced, fragmented, "Merged feature runs changed rendered pixels for \(text)")
            if features.values.contains(1) {
                let ordinary = try renderedData(attributedScripture(text: text, features: [:]))
                XCTAssertNotEqual(coalesced, ordinary, "The merged sheva/dagesh run rendered like ordinary text")
            }
        }
    }

    private func attributedScripture(text: String, features: [Int: UInt8]) throws -> NSAttributedString {
        let size: CGFloat = 32
        let base = try XCTUnwrap(UIFont(name: "AlHeperekUI-Regular", size: size))
        let result = NSMutableAttributedString(string: text, attributes: [.font: base])
        var start = text.startIndex
        var style: UInt8 = 0

        func closeRun(through end: String.Index) {
            defer { start = end }
            guard start < end, style != 0 else { return }
            let range = NSRange(start..<end, in: text)
            result.addAttribute(.font, value: featureFont(base: base, size: size, flags: style), range: range)
        }

        for (offset, index) in text.indices.enumerated() {
            let next = features[offset] ?? 0
            if next != style {
                closeRun(through: index)
                style = next
            }
        }
        closeRun(through: text.endIndex)
        return result
    }

    private func featureFont(base: UIFont, size: CGFloat, flags: UInt8) -> UIFont {
        let selectors = [kStylisticAltFourOnSelector, kStylisticAltFiveOnSelector, kStylisticAltSixOnSelector]
        let settings: [[UIFontDescriptor.FeatureKey: Int]] = selectors.enumerated().compactMap { offset, value in
            guard flags & (1 << offset) != 0 else { return nil }
            return [.type: Int(kStylisticAlternativesType), .selector: Int(value)]
        }
        return UIFont(
            descriptor: base.fontDescriptor.addingAttributes([.featureSettings: settings]),
            size: size
        )
    }

    private func renderedData(_ attributed: NSAttributedString) throws -> Data {
        let bounds = attributed.boundingRect(
            with: CGSize(width: 1_000, height: 1_000),
            options: [.usesFontLeading, .usesLineFragmentOrigin],
            context: nil
        )
        let size = CGSize(width: ceil(bounds.width) + 4, height: ceil(bounds.height) + 4)
        let image = UIGraphicsImageRenderer(size: size).image { context in
            UIColor.white.setFill()
            context.fill(CGRect(origin: .zero, size: size))
            attributed.draw(in: CGRect(x: 2, y: 2, width: size.width - 4, height: size.height - 4))
        }
        let cgImage = try XCTUnwrap(image.cgImage)
        let pixels = try XCTUnwrap(cgImage.dataProvider?.data)
        return pixels as Data
    }
}
