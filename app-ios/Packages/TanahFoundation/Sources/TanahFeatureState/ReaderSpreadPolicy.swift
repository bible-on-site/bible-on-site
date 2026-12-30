import Foundation

/// Width-aware reader spread contract. Regular-width windows still stay in
/// single-page mode when split-view or Stage Manager leaves too little room.
public enum ReaderSpreadPolicy {
    public static let minimumSpreadWidth = HomeLayoutPolicy.minimumMultiColumnWidth

    public static func usesSpread(
        widthClass: ShellWidthClass,
        usesAccessibilityLayout: Bool,
        availableWidth: Double,
        scaledMinimumWidth: Double
    ) -> Bool {
        widthClass == .regular && !usesAccessibilityLayout && availableWidth >= scaledMinimumWidth
    }
}
