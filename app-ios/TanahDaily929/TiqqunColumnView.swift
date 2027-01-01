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
        Canvas { context, _ in
            for (index, drawing) in drawings.enumerated() {
                drawing.draw(in: context, top: CGFloat(index) * rowHeight, height: rowHeight)
            }
        }
        // Positions are computed from the right edge, so nothing may mirror them.
        .environment(\.layoutDirection, .leftToRight)
        .frame(width: width, height: rowHeight * CGFloat(column.rows.count))
        .accessibilityChildren {
            if exposesAccessibilityRows {
                VStack(spacing: 0) {
                    ForEach(column.rows.indices, id: \.self) { index in
                        Text(accessibilityText(column.rows[index]))
                            .frame(height: rowHeight)
                            .accessibilityIdentifier("TiqqunRow-\(column.number)-\(index)")
                            .accessibilityHidden(column.rows[index].blocks.isEmpty)
                    }
                }
            }
        }
        .accessibilityHidden(!exposesAccessibilityRows)
    }

    private func accessibilityText(_ row: TorahScrollRow) -> String {
        row.blocks.joined().map { word in
            side == .written
                ? word.displayWritten(preferences: preferences) : word.displayPointed(preferences: preferences)
        }.filter { !$0.isEmpty }.joined(separator: " ")
    }
}

private struct TiqqunRowDrawing {
    private struct DisplayWord {
        let word: TorahScrollWord
        let value: String
        let styled: Text?
    }

    private struct Glyphs {
        let text: GraphicsContext.ResolvedText
        let size: CGSize
        let baseline: CGFloat
        let isOutside: Bool
        let joinsNext: Bool
        /// Distance from the word's right edge to a severed letter, and its width.
        let severed: (offset: CGFloat, width: CGFloat)?
    }

    private static let maxLetterStretch: CGFloat = 1.12
    private static let outsideOpacity = 0.5
    /// Vocalized letters are drawn smaller, leaving their marks room.
    private static let pointedScale: CGFloat = 0.9
    private static let unbounded = CGSize(width: CGFloat.infinity, height: CGFloat.infinity)

    let row: TorahScrollRow
    let side: TiqqunSide
    let letterSize: CGFloat
    let columnWidth: CGFloat
    let ink: TiqqunInk
    private let displayBlocks: [[DisplayWord]]

    @MainActor
    init(
        row: TorahScrollRow, side: TiqqunSide, letterSize: CGFloat, columnWidth: CGFloat, ink: TiqqunInk,
        preferences: ShellPreferenceSnapshot
    ) {
        self.row = row
        self.side = side
        self.letterSize = letterSize
        self.columnWidth = columnWidth
        self.ink = ink
        let size = letterSize * Self.pointedScale
        displayBlocks = row.blocks.map { words in
            words.map { word in
                if side == .written {
                    return DisplayWord(word: word, value: word.displayWritten(preferences: preferences), styled: nil)
                }
                let reading = word.pointedReading(preferences: preferences)
                guard !reading.features.isEmpty else {
                    return DisplayWord(word: word, value: reading.text, styled: nil)
                }
                let text = AppTypography.scripture(reading, prefix: "\u{200F}", suffix: "\u{200F}", size: size)
                return DisplayWord(
                    word: word, value: reading.text,
                    styled: text.font(AppTypography.fixedFont(size: size)).foregroundColor(ink.text))
            }
        }
    }

    private var fontSize: CGFloat { side == .written ? letterSize : letterSize * Self.pointedScale }
    private var wordSpace: CGFloat { fontSize * 0.3 }

    func draw(in context: GraphicsContext, top: CGFloat, height: CGFloat) {
        if side == .written {
            // The scored line the letters hang from.
            let line = CGRect(x: 0, y: top + letterSize * 0.36, width: columnWidth, height: 1)
            context.fill(Path(line), with: .color(ink.scored))
        } else {
            drawMargin(in: context, top: top, height: height)
        }
        let blocks = displayBlocks.map { words in
            words.compactMap { glyphs(for: $0, in: context) }
        }.filter { !$0.isEmpty }
        let widths = blocks.map(naturalWidth)
        let natural = widths.reduce(0, +)
        guard natural > 0 else { return }

        let baseline = top + height * 0.68
        // Section and song spaces keep at least one word space each.
        let gaps = CGFloat(blocks.count - 1)
        let fit = min(1, columnWidth / (natural + gaps * wordSpace))
        guard blocks.count > 1 else {
            drawSingle(blocks[0], natural: natural, fit: fit, baseline: baseline, in: context)
            return
        }
        let gap = (columnWidth - natural * fit) / gaps
        var right = columnWidth
        for (block, width) in zip(blocks, widths) {
            draw(block, from: CGPoint(x: right, y: baseline), scale: fit, extraSpace: 0, in: context)
            right -= width * fit + gap
        }
    }

    /// A full row meets both edges: letters widen a little, then the word
    /// spaces take the rest. An open section keeps its natural width.
    private func drawSingle(
        _ block: [Glyphs], natural: CGFloat, fit: CGFloat, baseline: CGFloat, in context: GraphicsContext
    ) {
        guard !row.isOpen else {
            draw(block, from: CGPoint(x: columnWidth, y: baseline), scale: fit, extraSpace: 0, in: context)
            return
        }
        let limit = side == .written ? Self.maxLetterStretch : 1
        let scale = min(columnWidth / natural, limit)
        let spaces = block.dropLast().filter { !$0.joinsNext }.count
        let extra = spaces > 0 ? (columnWidth / scale - natural) / CGFloat(spaces) : 0
        draw(block, from: CGPoint(x: columnWidth, y: baseline), scale: scale, extraSpace: extra, in: context)
    }

    /// Draws words leftwards from the right end of their baseline.
    private func draw(
        _ block: [Glyphs], from origin: CGPoint, scale: CGFloat, extraSpace: CGFloat, in context: GraphicsContext
    ) {
        var context = context
        context.translateBy(x: origin.x, y: origin.y)
        context.scaleBy(x: scale, y: 1)
        var edge: CGFloat = 0
        for word in block {
            context.opacity = word.isOutside ? Self.outsideOpacity : 1
            context.draw(
                word.text, at: CGPoint(x: edge - word.size.width, y: -word.baseline), anchor: .topLeading)
            if let severed = word.severed {
                let cut = CGRect(
                    x: edge - severed.offset - severed.width, y: -fontSize * 0.32,
                    width: severed.width, height: fontSize * 0.05)
                context.fill(Path(cut), with: .color(ink.parchment))
            }
            edge -= word.size.width + (word.joinsNext ? 0 : wordSpace + extraSpace)
        }
    }

    private func naturalWidth(_ block: [Glyphs]) -> CGFloat {
        block.map(\.size.width).reduce(0, +)
            + CGFloat(block.dropLast().filter { !$0.joinsNext }.count) * wordSpace
    }

    private func glyphs(for display: DisplayWord, in context: GraphicsContext) -> Glyphs? {
        let word = display.word
        let value = display.value
        guard !value.isEmpty else { return nil }
        var text = display.styled ?? styled(value, size: fontSize)
        var severed: (offset: CGFloat, width: CGFloat)?
        // A masked word no longer holds the letter that the index points to.
        if side == .written, value == word.written, let special = word.special,
            let index = value.index(value.startIndex, offsetBy: special.letter, limitedBy: value.endIndex),
            index < value.endIndex
        {
            let before = String(value[..<index])
            let letter = String(value[index])
            let after = String(value[value.index(after: index)...])
            switch special.form {
            case .large, .small:
                let size = fontSize * (special.form == .large ? 1.4 : 0.65)
                text = styled(before, size: fontSize) + styled(letter, size: size) + styled(after, size: fontSize)
            case .broken:
                severed = (measure(before, in: context), measure(letter, in: context))
            }
        }
        let resolved = context.resolve(text)
        return Glyphs(
            text: resolved,
            size: resolved.measure(in: Self.unbounded),
            baseline: resolved.firstBaseline(in: Self.unbounded),
            isOutside: !word.inUnit,
            joinsNext: side == .pointed && value.hasSuffix("\u{05BE}"),
            severed: severed
        )
    }

    private func measure(_ value: String, in context: GraphicsContext) -> CGFloat {
        value.isEmpty ? 0 : context.resolve(styled(value, size: fontSize)).measure(in: Self.unbounded).width
    }

    /// Right-to-left marks keep the hyphen and apostrophe of a masked name in place.
    private func styled(_ value: String, size: CGFloat) -> Text {
        Text(verbatim: value.isEmpty ? "" : "\u{200F}\(value)\u{200F}")
            .font(AppTypography.fixedFont(size: size))
            .foregroundColor(ink.text)
    }

    /// Aliyot, perek and pasuk letters beside the row, as printed tiqqunim place them.
    private func drawMargin(in context: GraphicsContext, top: CGFloat, height: CGFloat) {
        let pesukim = row.pesukim.map { word in
            let number = HebrewNumerals.letters(for: word.pasuk)
            guard word.pasuk == 1 else { return number }
            return "\(HebrewNumerals.letters(for: Self.perekNumber(word.perekID))) \(number)"
        }.joined(separator: ", ")
        var lines = row.aliyot.map { Text(verbatim: $0).font(AppTypography.fixedFont(size: 11, weight: .bold)) }
        if !pesukim.isEmpty {
            lines.append(Text(verbatim: pesukim).font(AppTypography.fixedFont(size: 11)))
        }
        let lineHeight: CGFloat = 12
        var middle = top + height / 2 - lineHeight * CGFloat(lines.count - 1) / 2
        for line in lines {
            context.draw(
                line.foregroundColor(ink.margin), at: CGPoint(x: columnWidth + 6, y: middle), anchor: .leading)
            middle += lineHeight
        }
    }

    private static func perekNumber(_ perekID: Int) -> Int {
        // Last perek of each sefer of the Torah, before the one asked for.
        perekID - ([0, 50, 90, 117, 153].last { $0 < perekID } ?? 0)
    }
}
