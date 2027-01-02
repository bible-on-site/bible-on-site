import CoreText
import SwiftUI
import TanahFeatureState
import UIKit

enum AppTypography {
    enum Weight: String, CaseIterable {
        case regular = "Regular"
        case semibold = "SemiBold"
        case bold = "Bold"

        var postScriptName: String { "AlHeperekUI-\(rawValue)" }
    }

    struct Metrics {
        let swiftUI: Font.TextStyle
        let uiKit: UIFont.TextStyle
        let size: CGFloat

        init(_ swiftUI: Font.TextStyle, _ uiKit: UIFont.TextStyle, _ size: CGFloat) {
            self.swiftUI = swiftUI
            self.uiKit = uiKit
            self.size = size
        }
    }

    enum Style {
        case largeTitle, title, title2, title3, headline, body, subheadline, footnote, caption, caption2

        var metrics: Metrics {
            switch self {
            case .largeTitle: return Metrics(.largeTitle, .largeTitle, 34)
            case .title: return Metrics(.title, .title1, 28)
            case .title2: return Metrics(.title2, .title2, 22)
            case .title3: return Metrics(.title3, .title3, 20)
            case .headline: return Metrics(.headline, .headline, 17)
            case .body: return Metrics(.body, .body, 17)
            case .subheadline: return Metrics(.subheadline, .subheadline, 15)
            case .footnote: return Metrics(.footnote, .footnote, 13)
            case .caption: return Metrics(.caption, .caption1, 12)
            case .caption2: return Metrics(.caption2, .caption2, 11)
            }
        }

        var defaultWeight: Weight { self == .headline ? .semibold : .regular }
    }

    static func font(_ style: Style, weight: Weight? = nil) -> Font {
        font(size: style.metrics.size, relativeTo: style, weight: weight)
    }

    static func font(size: CGFloat, relativeTo style: Style = .body, weight: Weight? = nil) -> Font {
        .custom((weight ?? style.defaultWeight).postScriptName, size: size, relativeTo: style.metrics.swiftUI)
    }

    static func fixedFont(size: CGFloat, weight: Weight = .regular) -> Font {
        .custom(weight.postScriptName, fixedSize: size)
    }

    static func uiFont(
        _ style: Style,
        weight: Weight? = nil,
        compatibleWith traits: UITraitCollection? = nil
    ) -> UIFont? {
        guard let font = UIFont(name: (weight ?? style.defaultWeight).postScriptName, size: style.metrics.size)
        else { return nil }
        return UIFontMetrics(forTextStyle: style.metrics.uiKit).scaledFont(for: font, compatibleWith: traits)
    }

    @MainActor
    static func configureUIKitAppearance() {
        applyNavigationAppearance(to: UINavigationBar.appearance())

        let tabBarItem = UITabBarItem.appearance()
        tabBarItem.setTitleTextAttributes(attributes(.caption2), for: .normal)
        tabBarItem.setTitleTextAttributes(attributes(.caption2, weight: .semibold), for: .selected)

        let searchField = UISearchTextField.appearance(whenContainedInInstancesOf: [UISearchBar.self])
        searchField.font = uiFont(.body)
        searchField.adjustsFontForContentSizeCategory = true
    }

    @MainActor
    static func applyNavigationAppearance(to bar: UINavigationBar, compatibleWith traits: UITraitCollection? = nil) {
        let appearance = UINavigationBarAppearance()
        appearance.configureWithDefaultBackground()
        appearance.titleTextAttributes = attributes(.headline, compatibleWith: traits)
        appearance.largeTitleTextAttributes = attributes(.largeTitle, weight: .bold, compatibleWith: traits)

        let buttons: [(UIBarButtonItemAppearance, Weight)] = [
            (appearance.buttonAppearance, .regular),
            (appearance.doneButtonAppearance, .semibold),
            (appearance.backButtonAppearance, .regular)
        ]
        for (button, weight) in buttons {
            let titleAttributes = attributes(.body, weight: weight, compatibleWith: traits)
            for state in [button.normal, button.highlighted, button.disabled, button.focused] {
                state.titleTextAttributes = titleAttributes
            }
        }
        bar.standardAppearance = appearance
        bar.compactAppearance = appearance
        bar.scrollEdgeAppearance = appearance
        bar.compactScrollEdgeAppearance = appearance
    }

    private static func attributes(
        _ style: Style,
        weight: Weight? = nil,
        compatibleWith traits: UITraitCollection? = nil
    ) -> [NSAttributedString.Key: Any] {
        uiFont(style, weight: weight, compatibleWith: traits).map { [.font: $0] } ?? [:]
    }
}

extension AppTypography {
    private struct ReadingFontKey: Hashable {
        let size: CGFloat
        let flags: UInt8
        let bold: Bool
    }

    @MainActor
    private static var readingFonts: [ReadingFontKey: Font] = [:]
    @MainActor
    private static var readingFontRecency: [ReadingFontKey] = []
    private static let readingFontCacheLimit = 64

    /// Core Text stylistic sets 4, 5 and 6. Fallback fonts always get
    /// ordinary Hebrew points and never receive private display characters.
    @MainActor
    static func readingFont(size: CGFloat, flags: UInt8, bold: Bool) -> Font {
        let key = ReadingFontKey(size: size, flags: flags, bold: bold)
        if let cached = readingFonts[key] {
            readingFontRecency.removeAll { $0 == key }
            readingFontRecency.append(key)
            return cached
        }
        let weight: Weight = bold ? .bold : .regular
        let created: Font
        if flags == 0 {
            created = fixedFont(size: size, weight: weight)
        } else if let font = UIFont(name: weight.postScriptName, size: size) {
            let selectors = [kStylisticAltFourOnSelector, kStylisticAltFiveOnSelector, kStylisticAltSixOnSelector]
            let settings: [[UIFontDescriptor.FeatureKey: Int]] = selectors.enumerated().compactMap { offset, value in
                guard flags & (1 << offset) != 0 else { return nil }
                return [.type: Int(kStylisticAlternativesType), .selector: Int(value)]
            }
            let descriptor = font.fontDescriptor.addingAttributes([.featureSettings: settings])
            created = Font(UIFont(descriptor: descriptor, size: size) as CTFont)
        } else {
            created = fixedFont(size: size, weight: weight)
        }
        readingFonts[key] = created
        readingFontRecency.removeAll { $0 == key }
        readingFontRecency.append(key)
        while readingFontRecency.count > readingFontCacheLimit {
            readingFonts.removeValue(forKey: readingFontRecency.removeFirst())
        }
        return created
    }

    @MainActor
    static func scripture(
        _ reading: NiqqudReading, prefix: String, suffix: String = "", size: CGFloat,
        highlight: Range<String.Index>? = nil
    ) -> Text {
        if reading.features.isEmpty, highlight == nil { return Text(verbatim: prefix + reading.text + suffix) }
        var result = AttributedString(prefix)
        var fonts: [UInt8: Font] = [:]
        let text = reading.text
        let features = NiqqudFeatureMerger.merge(text: text, features: reading.features)
        var start = text.startIndex
        var style: UInt8 = 0
        func appendRun(through end: String.Index) {
            guard start < end else { return }
            var run = AttributedString(String(text[start..<end]))
            let bold = style & 8 != 0
            if bold { run.foregroundColor = HomeColors.blue }
            if style != 0 {
                let font = fonts[style] ?? readingFont(size: size, flags: style & 7, bold: bold)
                fonts[style] = font
                run.font = font
            }
            result += run
        }
        for (offset, index) in text.indices.enumerated() {
            let next = (features[offset] ?? 0) | (highlight?.contains(index) == true ? 8 : 0)
            if next != style {
                appendRun(through: index)
                style = next
                start = index
            }
        }
        appendRun(through: text.endIndex)
        if !suffix.isEmpty { result += AttributedString(suffix) }
        return Text(result)
    }
}
