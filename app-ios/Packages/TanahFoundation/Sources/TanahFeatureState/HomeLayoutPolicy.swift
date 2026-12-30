import Foundation

public enum ShellWidthClass: Equatable, Sendable {
    case compact
    case regular
}

/// Size-class-driven Home layout contract. Accessibility text sizes keep the
/// single-column compact arrangement even when the window itself is regular width.
public struct HomeLayoutPolicy: Equatable, Sendable {
    public static let minimumMultiColumnWidth = 800.0

    public let usesMultiColumn: Bool
    public let maximumContentWidth: Double
    public let featureColumnWidth: Double

    public init(widthClass: ShellWidthClass, usesAccessibilityLayout: Bool, availableWidth: Double) {
        usesMultiColumn =
            widthClass == .regular && !usesAccessibilityLayout && availableWidth >= Self.minimumMultiColumnWidth
        maximumContentWidth = usesMultiColumn ? 1_280 : 680
        featureColumnWidth = usesMultiColumn ? 380 : 680
    }
}
