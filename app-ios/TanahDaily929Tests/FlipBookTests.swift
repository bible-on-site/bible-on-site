import CoreGraphics
import Foundation
import TanahFeatureState
import XCTest

final class FlipBookTests: XCTestCase {
    func testScrollAnchorUsesThePasukIntersectingTheTopReadingEdge() {
        let frames = [
            1: CGRect(x: 0, y: -140, width: 320, height: 80),
            2: CGRect(x: 0, y: -30, width: 320, height: 80),
            3: CGRect(x: 0, y: 70, width: 320, height: 80)
        ]

        XCTAssertEqual(ReaderScrollAnchorPolicy.currentPasuk(frames: frames), 2)
    }

    func testScrollAnchorUsesFirstUpcomingPasukAtTheStart() {
        let frames = [
            1: CGRect(x: 0, y: 80, width: 320, height: 80),
            2: CGRect(x: 0, y: 180, width: 320, height: 80)
        ]

        XCTAssertEqual(ReaderScrollAnchorPolicy.currentPasuk(frames: frames), 1)
        XCTAssertNil(ReaderScrollAnchorPolicy.currentPasuk(frames: [:]))
    }

    func testCalendarAnchorDistinguishesHeadingFromFirstPasuk() {
        let headingVisible = [1: CGRect(x: 0, y: 80, width: 320, height: 80)]
        let firstPasukAtEdge = [1: CGRect(x: 0, y: 0, width: 320, height: 80)]

        XCTAssertEqual(
            ReaderScrollAnchorPolicy.calendarAnchor(frames: headingVisible), ReaderScrollAnchorPolicy.headingAnchor)
        XCTAssertEqual(ReaderScrollAnchorPolicy.calendarAnchor(frames: firstPasukAtEdge), 1)
        XCTAssertNil(ReaderScrollAnchorPolicy.calendarAnchor(frames: [:]))
    }

    func testReaderSpreadRequiresTheShellMinimumWidthEvenOnRegularWidthClass() {
        XCTAssertFalse(
            ReaderSpreadPolicy.usesSpread(
                widthClass: .regular,
                usesAccessibilityLayout: false,
                availableWidth: ReaderSpreadPolicy.minimumSpreadWidth - 1
            )
        )
        XCTAssertTrue(
            ReaderSpreadPolicy.usesSpread(
                widthClass: .regular,
                usesAccessibilityLayout: false,
                availableWidth: ReaderSpreadPolicy.minimumSpreadWidth
            )
        )
    }

    func testReaderSpreadStaysSinglePageForCompactWidthOrAccessibilityText() {
        XCTAssertFalse(
            ReaderSpreadPolicy.usesSpread(
                widthClass: .compact,
                usesAccessibilityLayout: false,
                availableWidth: ReaderSpreadPolicy.minimumSpreadWidth
            )
        )
        XCTAssertFalse(
            ReaderSpreadPolicy.usesSpread(
                widthClass: .regular,
                usesAccessibilityLayout: true,
                availableWidth: ReaderSpreadPolicy.minimumSpreadWidth
            )
        )
    }
}
