import SwiftUI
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
