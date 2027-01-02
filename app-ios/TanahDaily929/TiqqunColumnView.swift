import SwiftUI
import TanahFeatureState

enum TiqqunDisplay: String, CaseIterable, Identifiable {
    case scroll
    case both
    case pointed

    var id: String { rawValue }

    var label: String {
        switch self {
        case .scroll: return "ספר תורה"
        case .both: return "זה מול זה"
        case .pointed: return "ניקוד וטעמים"
        }
    }

    /// The vocalized side comes first, on the right.
    var sides: [TiqqunSide] {
        switch self {
        case .scroll: return [.written]
        case .both: return [.pointed, .written]
        case .pointed: return [.pointed]
        }
    }
}

struct TiqqunRowMetrics: Equatable {
    /// Y of row zero's top in the vertical scroll viewport.
    let rowZeroY: CGFloat
    let rowHeight: CGFloat
}

struct TiqqunRowPlace {
    let columnIndex: Int
    let rowIndex: Int
    /// Pixels from the vertical viewport's top to this row's top.
    let viewportOffset: CGFloat
}

/// One scroll row temporarily shown in its vocalized form.
struct TiqqunPeekedRow: Equatable {
    let columnNumber: Int
    let rowIndex: Int

    /// Shows the pressed row vocalized, or closes it when it already is.
    static func toggled(current: TiqqunPeekedRow?, columnNumber: Int, rowIndex: Int) -> TiqqunPeekedRow? {
        let row = TiqqunPeekedRow(columnNumber: columnNumber, rowIndex: rowIndex)
        return current == row ? nil : row
    }
}

/// Mutable measurements that change while scrolling without invalidating the reader view.
final class TiqqunScrollTracker {
    var rowMetrics: TiqqunRowMetrics?
    var columnIndex = 0
}

struct TiqqunRowMetricsKey: PreferenceKey {
    static let defaultValue: TiqqunRowMetrics? = nil

    static func reduce(value: inout TiqqunRowMetrics?, nextValue: () -> TiqqunRowMetrics?) {
        value = nextValue() ?? value
    }
}

enum TiqqunRowContinuity {
    private static let boundaryTolerance: CGFloat = 0.5

    /// Reads the first whole row at or below the viewport top, keeping its exact screen offset.
    static func capture(metrics: TiqqunRowMetrics, columnIndex: Int, rowCount: Int) -> TiqqunRowPlace {
        let rowPosition = -metrics.rowZeroY / metrics.rowHeight
        let nearest = rowPosition.rounded()
        // Scroll positions can sit a fraction of a pixel from an exact row boundary.
        let rawIndex =
            abs(rowPosition - nearest) * metrics.rowHeight <= boundaryTolerance
            ? Int(nearest) : Int(rowPosition.rounded(.up))
        let rowIndex = min(max(rawIndex, 0), rowCount - 1)
        return TiqqunRowPlace(
            columnIndex: columnIndex,
            rowIndex: rowIndex,
            viewportOffset: metrics.rowZeroY + CGFloat(rowIndex) * metrics.rowHeight
        )
    }

    /// Reads the exact viewport place of [rowIndex], for a press inside that row.
    static func at(metrics: TiqqunRowMetrics, columnIndex: Int, rowIndex: Int) -> TiqqunRowPlace {
        TiqqunRowPlace(
            columnIndex: columnIndex,
            rowIndex: rowIndex,
            viewportOffset: metrics.rowZeroY + CGFloat(rowIndex) * metrics.rowHeight
        )
    }

    /// Position above which scrolling restores the held row to its held viewport offset.
    static func markerHeight(
        place: TiqqunRowPlace, letterSize: CGFloat, casingTopHeight: CGFloat, upperMargin: CGFloat, rowHeight: CGFloat
    ) -> CGFloat {
        let rowTop = casingTopHeight + letterSize * (upperMargin + rowHeight * CGFloat(place.rowIndex))
        return max(0, rowTop - place.viewportOffset)
    }
}

enum TiqqunSide {
    case pointed
    case written
}

struct TiqqunInk {
    let parchment: Color
    let text: Color
    let margin: Color
    let scored: Color

    /// Parchment stays light with black ink in every color scheme: it depicts
    /// a physical scroll.
    static func ink(contrast: ColorSchemeContrast) -> TiqqunInk {
        guard contrast != .increased else {
            return TiqqunInk(parchment: .white, text: .black, margin: .black, scored: .clear)
        }
        let brown = Color(red: 107 / 255, green: 74 / 255, blue: 31 / 255)
        return TiqqunInk(
            parchment: Color(red: 241 / 255, green: 228 / 255, blue: 198 / 255),
            text: Color(red: 23 / 255, green: 19 / 255, blue: 13 / 255),
            margin: brown, scored: brown.opacity(0.26)
        )
    }
}

/// One side of a scroll column. Rows are the scroll's own and never wrap, so
/// each is drawn word by word to meet both column edges as a scribe does.
struct TiqqunColumnSideView: View {
    /// Row height in letter sizes.
    static let rowHeight: CGFloat = 1.55
    static let marginWidth: CGFloat = 44

    let column: TorahScrollColumn
    let side: TiqqunSide
    let letterSize: CGFloat
    let ink: TiqqunInk
    let preferences: ShellPreferenceSnapshot
    /// One physical row is read once, from the leading side of the chosen view.
    let exposesAccessibilityRows: Bool
    /// Row vocalized in place on the written side.
    let peekedRow: Int?
    /// Row press action; nil where the facing view has no row toggle.
    let onRowPress: ((Int) -> Void)?

    private static let peekBackingHorizontalEms: CGFloat = 0.22
    private static let peekBackingVerticalEms: CGFloat = 0.12
    private static let peekBacking = Color(red: 1, green: 250 / 255, blue: 235 / 255)

    private var rowHeight: CGFloat { letterSize * Self.rowHeight }
    private var columnWidth: CGFloat { letterSize * column.width }
    private var width: CGFloat { columnWidth + (side == .pointed ? Self.marginWidth : 0) }

    var body: some View {
        // Build the fonts on the main actor. Canvas measures and draws the same prepared words.
        let drawings = column.rows.map { row in
            TiqqunRowDrawing(
                row: row, side: side, letterSize: letterSize, columnWidth: columnWidth, ink: ink,
                preferences: preferences)
        }
        let peekDrawing = peekedRow.flatMap { index -> TiqqunRowDrawing? in
            guard side == .written, column.rows.indices.contains(index) else { return nil }
            return TiqqunRowDrawing(
                row: column.rows[index], side: .pointed, letterSize: letterSize, columnWidth: columnWidth, ink: ink,
                preferences: preferences)
        }
        Canvas { context, _ in
            for (index, drawing) in drawings.enumerated() {
                drawing.draw(in: context, top: CGFloat(index) * rowHeight, height: rowHeight)
            }
            if let peekedRow, let peekDrawing {
                let top = CGFloat(peekedRow) * rowHeight
                drawPeekBacking(in: context, top: top)
                peekDrawing.draw(in: context, top: top, height: rowHeight, drawsDecorations: false)
            }
        }
        // Positions are computed from the right edge, so nothing may mirror them.
        .frame(width: width, height: rowHeight * CGFloat(column.rows.count))
        .overlay(alignment: .topLeading) {
            if let onRowPress {
                VStack(spacing: 0) {
                    ForEach(column.rows.indices, id: \.self) { index in
                        Color.clear
                            .frame(maxWidth: .infinity, minHeight: rowHeight, maxHeight: rowHeight)
                            .contentShape(Rectangle())
                            .onTapGesture {
                                guard !column.rows[index].blocks.isEmpty else { return }
                                onRowPress(index)
                            }
                    }
                }
                .frame(width: columnWidth)
                .accessibilityHidden(true)
            }
        }
        .environment(\.layoutDirection, .leftToRight)
        .accessibilityChildren {
            if exposesAccessibilityRows {
                VStack(spacing: 0) {
                    ForEach(column.rows.indices, id: \.self) { index in
                        let text = accessibilityText(column.rows[index], rowIndex: index)
                        Text(text)
                            .frame(height: rowHeight)
                            .accessibilityIdentifier("TiqqunRow-\(column.number)-\(index)")
                            .accessibilityHidden(text.isEmpty)
                            .modifier(
                                TiqqunRowPressAccessibilityAction(enabled: onRowPress != nil) {
                                    onRowPress?(index)
                                }
                            )
                    }
                }
            }
        }
        .accessibilityHidden(!exposesAccessibilityRows)
    }

    /// The light backing parts one vocalized peek row from the scroll letters beneath it.
    private func drawPeekBacking(in context: GraphicsContext, top: CGFloat) {
        let horizontalPad = letterSize * Self.peekBackingHorizontalEms
        let verticalPad = letterSize * Self.peekBackingVerticalEms
        let rect = CGRect(
            x: -horizontalPad,
            y: top - verticalPad / 2,
            width: columnWidth + horizontalPad * 2,
            height: rowHeight + verticalPad
        )
        context.fill(Path(roundedRect: rect, cornerRadius: horizontalPad), with: .color(Self.peekBacking))
    }

    private func accessibilityText(_ row: TorahScrollRow, rowIndex: Int) -> String {
        Self.accessibilityText(row: row, side: side, preferences: preferences, peeked: rowIndex == peekedRow)
    }

    static func accessibilityText(
        row: TorahScrollRow, side: TiqqunSide, preferences: ShellPreferenceSnapshot, peeked: Bool = false
    ) -> String {
        let effectiveSide: TiqqunSide = side == .written && peeked ? .pointed : side
        return row.blocks.joined().map { word in
            effectiveSide == .written
                ? word.displayWritten(preferences: preferences) : word.displayPointed(preferences: preferences)
        }.filter { !$0.isEmpty }.joined(separator: " ")
    }
}

private struct TiqqunRowPressAccessibilityAction: ViewModifier {
    let enabled: Bool
    let action: () -> Void

    func body(content: Content) -> some View {
        if enabled {
            content.accessibilityAction(named: Text("מעבר בין ספר תורה לניקוד וטעמים"), action)
        } else {
            content
        }
    }
}
