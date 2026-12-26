import TanahFeatureState
import XCTest

final class HomeLayoutPolicyTests: XCTestCase {
    func testCompactWidthKeepsTheCenteredSingleColumnContract() {
        let policy = HomeLayoutPolicy(widthClass: .compact, usesAccessibilityLayout: false, availableWidth: 1_024)

        XCTAssertFalse(policy.usesMultiColumn)
        XCTAssertEqual(policy.maximumContentWidth, 680)
    }

    func testRegularWidthUsesMultiColumnHomeLayoutWhenThereIsRoom() {
        let policy = HomeLayoutPolicy(widthClass: .regular, usesAccessibilityLayout: false, availableWidth: 1_024)

        XCTAssertTrue(policy.usesMultiColumn)
        XCTAssertGreaterThan(policy.maximumContentWidth, 680)
        XCTAssertLessThan(policy.featureColumnWidth, policy.maximumContentWidth)
    }

    func testRegularWidthBelowTheMultiColumnMinimumKeepsSingleColumnLayout() {
        let policy = HomeLayoutPolicy(
            widthClass: .regular,
            usesAccessibilityLayout: false,
            availableWidth: HomeLayoutPolicy.minimumMultiColumnWidth - 1
        )

        XCTAssertFalse(policy.usesMultiColumn)
        XCTAssertEqual(policy.maximumContentWidth, 680)
    }

    func testAccessibilityTextSizesKeepSingleColumnLayoutOnRegularWidth() {
        let policy = HomeLayoutPolicy(widthClass: .regular, usesAccessibilityLayout: true, availableWidth: 1_024)

        XCTAssertFalse(policy.usesMultiColumn)
        XCTAssertEqual(policy.maximumContentWidth, 680)
    }
}
