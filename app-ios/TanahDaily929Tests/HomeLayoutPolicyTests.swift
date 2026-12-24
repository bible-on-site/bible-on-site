import TanahFeatureState
import XCTest

final class HomeLayoutPolicyTests: XCTestCase {
    func testCompactWidthKeepsTheCenteredSingleColumnContract() {
        let policy = HomeLayoutPolicy(widthClass: .compact, usesAccessibilityLayout: false)

        XCTAssertFalse(policy.usesMultiColumn)
        XCTAssertEqual(policy.maximumContentWidth, 680)
    }

    func testRegularWidthUsesMultiColumnHomeLayout() {
        let policy = HomeLayoutPolicy(widthClass: .regular, usesAccessibilityLayout: false)

        XCTAssertTrue(policy.usesMultiColumn)
        XCTAssertGreaterThan(policy.maximumContentWidth, 680)
        XCTAssertLessThan(policy.featureColumnWidth, policy.maximumContentWidth)
    }

    func testAccessibilityTextSizesKeepSingleColumnLayoutOnRegularWidth() {
        let policy = HomeLayoutPolicy(widthClass: .regular, usesAccessibilityLayout: true)

        XCTAssertFalse(policy.usesMultiColumn)
        XCTAssertEqual(policy.maximumContentWidth, 680)
    }
}
