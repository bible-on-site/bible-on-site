import CoreGraphics
import Foundation
import TanahFeatureState
import UIKit
import XCTest

@testable import TanahDaily929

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
                availableWidth: ReaderSpreadPolicy.minimumSpreadWidth - 1,
                scaledMinimumWidth: ReaderSpreadPolicy.minimumSpreadWidth
            )
        )
        XCTAssertTrue(
            ReaderSpreadPolicy.usesSpread(
                widthClass: .regular,
                usesAccessibilityLayout: false,
                availableWidth: ReaderSpreadPolicy.minimumSpreadWidth,
                scaledMinimumWidth: ReaderSpreadPolicy.minimumSpreadWidth
            )
        )
    }

    func testReaderSpreadStaysSinglePageForCompactWidthOrAccessibilityText() {
        XCTAssertFalse(
            ReaderSpreadPolicy.usesSpread(
                widthClass: .compact,
                usesAccessibilityLayout: false,
                availableWidth: ReaderSpreadPolicy.minimumSpreadWidth,
                scaledMinimumWidth: ReaderSpreadPolicy.minimumSpreadWidth
            )
        )
        XCTAssertFalse(
            ReaderSpreadPolicy.usesSpread(
                widthClass: .regular,
                usesAccessibilityLayout: true,
                availableWidth: ReaderSpreadPolicy.minimumSpreadWidth,
                scaledMinimumWidth: ReaderSpreadPolicy.minimumSpreadWidth
            )
        )
    }

    func testReaderSpreadChecksTheScaledBodyWidthBoundary() {
        let sizes: [UIContentSizeCategory] = [.small, .large, .extraLarge, .extraExtraLarge, .extraExtraExtraLarge]
        let reference = ReaderSpreadPolicy.minimumSpreadWidth
        let metrics = UIFontMetrics(forTextStyle: .body)
        var previousMinimum = 0.0
        for size in sizes {
            let traits = UITraitCollection(preferredContentSizeCategory: size)
            let minimum = metrics.scaledValue(for: reference, compatibleWith: traits)
            XCTAssertGreaterThan(minimum, previousMinimum, size.rawValue)
            if size == .large { XCTAssertEqual(minimum, reference) }
            XCTAssertFalse(
                ReaderSpreadPolicy.usesSpread(
                    widthClass: .regular, usesAccessibilityLayout: false,
                    availableWidth: minimum - 1, scaledMinimumWidth: minimum),
                size.rawValue
            )
            XCTAssertTrue(
                ReaderSpreadPolicy.usesSpread(
                    widthClass: .regular, usesAccessibilityLayout: false,
                    availableWidth: minimum, scaledMinimumWidth: minimum),
                size.rawValue
            )
            previousMinimum = minimum
        }
    }

    func testReaderSpreadStaysSinglePageAboveTheAccessibilitySizeWidth() {
        let traits = UITraitCollection(preferredContentSizeCategory: .accessibilityExtraExtraExtraLarge)
        let minimum = UIFontMetrics(forTextStyle: .body).scaledValue(
            for: ReaderSpreadPolicy.minimumSpreadWidth, compatibleWith: traits)
        XCTAssertFalse(
            ReaderSpreadPolicy.usesSpread(
                widthClass: .regular, usesAccessibilityLayout: true,
                availableWidth: minimum + 1, scaledMinimumWidth: minimum)
        )
    }

    func testTiqqunRowCaptureTreatsAnExactBoundaryAsThatRow() {
        let metrics = TiqqunRowMetrics(rowZeroY: -31.0 * 28.0, rowHeight: 28)

        let place = TiqqunRowContinuity.capture(metrics: metrics, columnIndex: 1, rowCount: 42)

        XCTAssertEqual(place.columnIndex, 1)
        XCTAssertEqual(place.rowIndex, 31)
        XCTAssertEqual(place.viewportOffset, 0, accuracy: 0.0001)
    }

    func testTiqqunRowCaptureKeepsTheFirstWholeRowAtItsExactViewportOffset() {
        let metrics = TiqqunRowMetrics(rowZeroY: -18.4, rowHeight: 28)

        let place = TiqqunRowContinuity.capture(metrics: metrics, columnIndex: 1, rowCount: 42)

        XCTAssertEqual(place.rowIndex, 1)
        XCTAssertEqual(place.viewportOffset, 9.6, accuracy: 0.0001)
    }

    func testTiqqunHeldPlaceMarkerRestoresTheSameViewportOffset() {
        let place = TiqqunRowPlace(columnIndex: 1, rowIndex: 1, viewportOffset: 9.6)

        let height = TiqqunRowContinuity.markerHeight(
            place: place, letterSize: 16, casingTopHeight: 10, upperMargin: 2.2, rowHeight: 1.55)

        XCTAssertEqual(height, 60.4, accuracy: 0.0001)
    }

    func testTiqqunPeekTogglesOnlyTheSamePhysicalRow() {
        let row = TiqqunPeekedRow(columnNumber: 7, rowIndex: 31)
        let otherRow = TiqqunPeekedRow(columnNumber: 7, rowIndex: 30)
        let otherColumn = TiqqunPeekedRow(columnNumber: 8, rowIndex: 31)

        XCTAssertEqual(TiqqunPeekedRow.toggled(current: nil, columnNumber: 7, rowIndex: 31), row)
        XCTAssertNil(TiqqunPeekedRow.toggled(current: row, columnNumber: 7, rowIndex: 31))
        XCTAssertEqual(TiqqunPeekedRow.toggled(current: row, columnNumber: 7, rowIndex: 30), otherRow)
        XCTAssertEqual(TiqqunPeekedRow.toggled(current: row, columnNumber: 8, rowIndex: 31), otherColumn)
    }

    func testTiqqunPressedRowPlaceKeepsTheRowViewportOffset() {
        let metrics = TiqqunRowMetrics(rowZeroY: -18.4, rowHeight: 28)

        let place = TiqqunRowContinuity.at(metrics: metrics, columnIndex: 1, rowIndex: 3)

        XCTAssertEqual(place.rowIndex, 3)
        XCTAssertEqual(place.viewportOffset, 65.6, accuracy: 0.0001)
    }

    func testTiqqunPeekedRowTextUsesThePointedWordsOfTheSameRow() throws {
        let row = try openingTiqqunRow()
        let preferences = ShellPreferenceSnapshot(divineNameMaskingEnabled: false)

        let written = TiqqunColumnSideView.accessibilityText(
            row: row, side: .written, preferences: preferences, peeked: false)
        let peeked = TiqqunColumnSideView.accessibilityText(
            row: row, side: .written, preferences: preferences, peeked: true)

        XCTAssertEqual(written, "בראשית ברא אלהים את השמים ואת הארץ")
        XCTAssertTrue(peeked.contains("בְּרֵאשִׁ֖ית"))
        XCTAssertTrue(peeked.contains("אֱלֹהִ֑ים"))
        XCTAssertNotEqual(peeked, written)
    }

    private func openingTiqqunRow() throws -> TorahScrollRow {
        let start = ScriptureCoordinate(perekID: 1, pasuk: 1)
        let unit = ReadingUnit(
            unitID: 1, slug: "bereshit", seferID: 1, seferName: "בראשית", order: 1, heading: "בראשית",
            closingBreak: nil, ranges: [ScriptureRange(start: start, end: start)], auxiliaryReadings: [])
        let pasuk = SegmentedPerekPasuk(
            number: 1,
            segments: ["בְּרֵאשִׁ֖ית", "בָּרָ֣א", "אֱלֹהִ֑ים", "אֵ֥ת", "הַשָּׁמַ֖יִם", "וְאֵ֥ת", "הָאָֽרֶץ׃"]
                .map { TanahPasukSegment(type: .qri, value: $0) })
        let columns = try TorahScrollLayout.bundled().columns(for: unit, pesukimByPerek: [1: [pasuk]])
        return try XCTUnwrap(columns.first?.rows.first)
    }
}
