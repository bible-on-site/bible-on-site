import SwiftUI
import TanahFeatureState

private struct TiqqunColumnPositionKey: PreferenceKey {
    static let defaultValue: [Int: CGFloat] = [:]

    static func reduce(value: inout [Int: CGFloat], nextValue: () -> [Int: CGFloat]) {
        value.merge(nextValue()) { _, new in new }
    }
}

/// תיקון קוראים: the parasha in the rows and columns of a Sefer Torah.
struct TiqqunReaderView: View {
    private static let parchmentSpace = "TiqqunParchment"
    private static let compactWidth: CGFloat = 700
    /// Parchment sheets are sewn together every few columns; four is common.
    private static let columnsPerSheet = 4
    /// The lower margin of a scroll is wider than the upper one, in letter sizes.
    private static let upperMargin: CGFloat = 2.2
    private static let lowerMargin: CGFloat = 3
    private static let startMarkerID = "TiqqunParashaStart"
    private static let heldPlaceMarkerID = "TiqqunHeldPlace"
    private static let verticalScrollSpace = "TiqqunVerticalScrollSpace"

    let unit: ReadingUnit
    @ObservedObject var viewModel: ShellViewModel
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorSchemeContrast) private var contrast
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @AppStorage("tiqqunView") var display = TiqqunDisplay.scroll
    @AppStorage("tiqqunCasing") private var casing = TiqqunCasing.rollers
    @State var columns: [TorahScrollColumn]?
    @State private var loadFailed = false
    @State private var openColumn = 0
    @State private var requestedColumn: Int?
    @State private var startRequests = 0
    @State private var openedAtStart = false
    @State var tracker = TiqqunScrollTracker()
    @State var heldPlace: TiqqunRowPlace?
    @State var peekedRow: TiqqunPeekedRow?

    private var ink: TiqqunInk { .ink(contrast: contrast) }
    private var motionReduced: Bool { reduceMotion || ReaderMotionUITestOverride.isEnabled }

    private var displaySelection: Binding<TiqqunDisplay> {
        Binding(
            get: { display },
            set: { newValue in
                guard newValue != display else { return }
                holdPlace()
                peekedRow = nil
                display = newValue
            }
        )
    }

    private var casingSelection: Binding<TiqqunCasing> {
        Binding(
            get: { casing },
            set: { newValue in
                guard newValue != casing else { return }
                holdPlace()
                casing = newValue
            }
        )
    }

    var body: some View {
        VStack(spacing: 0) {
            toolbar
            if let columns, !columns.isEmpty {
                GeometryReader { geometry in
                    stage(columns, width: geometry.size.width)
                }
            } else {
                status
            }
        }
        .background(HomeColors.background.ignoresSafeArea())
        .environment(\.layoutDirection, .rightToLeft)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("TiqqunReader")
        .task { await load() }
    }

    private var toolbar: some View {
        VStack(spacing: 10) {
            HStack {
                Text("תיקון קוראים - פרשת \(unit.heading)")
                    .font(AppTypography.font(.headline))
                    .foregroundStyle(HomeColors.primaryText)
                    .accessibilityAddTraits(.isHeader)
                Spacer()
                Button("סגירה") { dismiss() }
                    .font(AppTypography.font(.body))
                    .frame(minHeight: 44)
                    .accessibilityIdentifier("TiqqunClose")
            }
            Picker("תצוגה", selection: displaySelection) {
                ForEach(TiqqunDisplay.allCases) { Text($0.label).tag($0) }
            }
            .accessibilityIdentifier("TiqqunDisplayPicker")
            HStack(spacing: 16) {
                Picker("מראה הספר", selection: casingSelection) {
                    ForEach(TiqqunCasing.allCases) { Text($0.label).tag($0) }
                }
                .accessibilityIdentifier("TiqqunCasingPicker")
                Button("לתחילת הפרשה") { startRequests += 1 }
                    .font(AppTypography.font(.subheadline))
                    .frame(minHeight: 44)
                    .accessibilityIdentifier("TiqqunToStart")
            }
        }
        .pickerStyle(.segmented)
        .padding(.horizontal, 16)
        .padding(.bottom, 10)
    }

    private var status: some View {
        VStack(spacing: 12) {
            Spacer()
            if loadFailed {
                Text("טעינת תיקון הקוראים נכשלה")
                    .font(AppTypography.font(.headline))
                    .foregroundStyle(HomeColors.primaryText)
                Button("נסה שוב") { Task { await load() } }
                    .buttonStyle(.borderedProminent)
                    .accessibilityIdentifier("TiqqunRetry")
            } else {
                ProgressView("טוען את תיקון הקוראים...")
            }
            Spacer()
        }
        .frame(maxWidth: .infinity)
    }
}

// MARK: - The Sefer Torah

extension TiqqunReaderView {
    private func stage(_ columns: [TorahScrollColumn], width: CGFloat) -> some View {
        let isCompact = width < Self.compactWidth
        let letterSize = letterSize(width: width, isCompact: isCompact)
        let height = parchmentHeight(letterSize: letterSize)
        return ScrollViewReader { proxy in
            ScrollView(.vertical) {
                verticalScrollContent(
                    columns, isCompact: isCompact, letterSize: letterSize, height: height)
            }
            .onAppear {
                guard !openedAtStart else { return }
                openedAtStart = true
                startRequests += 1
            }
            .coordinateSpace(name: Self.verticalScrollSpace)
            .onPreferenceChange(TiqqunRowMetricsKey.self) { metrics in
                tracker.rowMetrics = metrics
            }
            .onChange(of: display) { _ in
                restoreHeldPlace(columns: columns, proxy: proxy)
            }
            .onChange(of: casing) { _ in
                restoreHeldPlace(columns: columns, proxy: proxy)
            }
            .accessibilityIdentifier("TiqqunVerticalScroll")
            .onChange(of: startRequests) { _ in
                requestedColumn = columns.first?.number
                DispatchQueue.main.async {
                    withAnimation(motionReduced ? nil : .easeInOut(duration: 0.5)) {
                        proxy.scrollTo(Self.startMarkerID, anchor: .top)
                    }
                }
            }
        }
        .background(
            RadialGradient(
                colors: [
                    Color(red: 36 / 255, green: 63 / 255, blue: 115 / 255),
                    Color(red: 20 / 255, green: 38 / 255, blue: 74 / 255)
                ],
                center: .center, startRadius: 0, endRadius: max(width, 1))
        )
    }

    private func verticalScrollContent(
        _ columns: [TorahScrollColumn], isCompact: Bool, letterSize: CGFloat, height: CGFloat
    ) -> some View {
        HStack(alignment: .top, spacing: 0) {
            roller(columns, step: -1, isCompact: isCompact, height: height)
            parchmentWithStartMarker(columns, letterSize: letterSize, isCompact: isCompact, height: height)
            roller(columns, step: 1, isCompact: isCompact, height: height)
        }
        .background(alignment: .top) {
            if let heldPlace {
                heldPlaceMarker(
                    heldPlace, letterSize: letterSize, casingTopHeight: casing.topHeight(isCompact: isCompact))
            }
        }
        .padding(.horizontal, isCompact ? 1 : 12)
        .padding(.vertical, 6)
    }

    private func parchmentWithStartMarker(
        _ columns: [TorahScrollColumn], letterSize: CGFloat, isCompact: Bool, height: CGFloat
    ) -> some View {
        parchment(columns, letterSize: letterSize)
            .frame(height: height)
            .background(alignment: .top) { startMarker(columns, letterSize: letterSize) }
            .padding(.top, casing.topHeight(isCompact: isCompact))
    }

    private func parchmentHeight(letterSize: CGFloat) -> CGFloat {
        let rows = TiqqunColumnSideView.rowHeight * CGFloat(TorahScrollLayout.rowsPerColumn)
        return letterSize * (rows + Self.upperMargin + Self.lowerMargin)
    }

    /// Marks the row on which the parasha begins, for the vertical scroll.
    private func startMarker(_ columns: [TorahScrollColumn], letterSize: CGFloat) -> some View {
        let row = columns.first?.rows.firstIndex { $0.blocks.joined().contains(where: \.inUnit) } ?? 0
        return VStack(spacing: 0) {
            Color.clear.frame(
                height: letterSize * (Self.upperMargin + TiqqunColumnSideView.rowHeight * CGFloat(row)))
            Color.clear.frame(height: 1).id(Self.startMarkerID)
        }
        .accessibilityHidden(true)
    }

    /// Marks where the held row must stand after its view or casing changes.
    private func heldPlaceMarker(_ place: TiqqunRowPlace, letterSize: CGFloat, casingTopHeight: CGFloat) -> some View {
        let height = TiqqunRowContinuity.markerHeight(
            place: place, letterSize: letterSize, casingTopHeight: casingTopHeight,
            upperMargin: Self.upperMargin, rowHeight: TiqqunColumnSideView.rowHeight)
        return VStack(spacing: 0) {
            Color.clear.frame(height: height)
            Color.clear.frame(height: 1).id(Self.heldPlaceMarkerID)
        }
        .accessibilityHidden(true)
    }

    private func restoreHeldPlace(columns: [TorahScrollColumn], proxy: ScrollViewProxy) {
        guard let place = heldPlace else { return }
        if columns.indices.contains(place.columnIndex) {
            requestedColumn = columns[place.columnIndex].number
        }
        // The new view's row height is final after its first layout pass.
        DispatchQueue.main.async {
            proxy.scrollTo(Self.heldPlaceMarkerID, anchor: .top)
        }
    }

    private func letterSize(width: CGFloat, isCompact: Bool) -> CGFloat {
        let margin = display == .scroll ? 0 : TiqqunColumnSideView.marginWidth
        let beside: CGFloat = (isCompact ? 100 : 190) + margin
        return max(min(25, (width - beside) / 19.5), 8) * viewModel.preferencesSnapshot.pasukFontFactor
    }

    private func roller(
        _ columns: [TorahScrollColumn], step: Int, isCompact: Bool, height: CGFloat
    ) -> some View {
        let number = columns[min(openColumn, columns.count - 1)].number
        let total = Double(TorahScrollLayout.columnCount)
        let share = step < 0 ? Double(number - 1) / total : (total - Double(number)) / total
        return TiqqunRollerView(
            casing: casing, share: share, isCompact: isCompact, rollHeight: height, parchment: ink.parchment,
            label: step < 0 ? "גלילה לעמוד הקודם" : "גלילה לעמוד הבא"
        ) {
            let next = openColumn + step
            guard columns.indices.contains(next) else { return }
            requestedColumn = columns[next].number
        }
        .accessibilityIdentifier(step < 0 ? "TiqqunPreviousColumn" : "TiqqunNextColumn")
    }

    private func parchment(_ columns: [TorahScrollColumn], letterSize: CGFloat) -> some View {
        GeometryReader { geometry in
            // Its own reader, so rolling never moves the vertical scroll.
            ScrollViewReader { proxy in
                ScrollView(.horizontal, showsIndicators: false) {
                    LazyHStack(alignment: .top, spacing: letterSize * 2.4) {
                        ForEach(columns) { column in
                            columnView(column, letterSize: letterSize)
                                .id(column.number)
                        }
                    }
                    .padding(.horizontal, letterSize * 0.8)
                    .padding(.top, letterSize * Self.upperMargin)
                    .padding(.bottom, letterSize * Self.lowerMargin)
                }
                .onChange(of: requestedColumn) { number in
                    guard let number else { return }
                    // Lazy columns register their scroll anchors in the first layout pass.
                    DispatchQueue.main.async {
                        withAnimation(motionReduced ? nil : .easeInOut(duration: 0.5)) {
                            proxy.scrollTo(number, anchor: .center)
                        }
                        requestedColumn = nil
                    }
                }
            }
            .coordinateSpace(name: Self.parchmentSpace)
            .onPreferenceChange(TiqqunColumnPositionKey.self) { centers in
                let middle = geometry.size.width / 2
                guard let nearest = centers.min(by: { abs($0.value - middle) < abs($1.value - middle) }),
                    let index = columns.firstIndex(where: { $0.number == nearest.key })
                else { return }
                tracker.columnIndex = index
                guard index != openColumn else { return }
                openColumn = index
            }
        }
        .background(ink.parchment)
        .overlay(edgeShade.allowsHitTesting(false))
    }

    /// The parchment curves away from the reader where it meets the rolls.
    private var edgeShade: some View {
        let shade = Color(red: 70 / 255, green: 44 / 255, blue: 12 / 255).opacity(0.38)
        return HStack {
            LinearGradient(colors: [shade, .clear], startPoint: .leading, endPoint: .trailing).frame(width: 26)
            Spacer(minLength: 0)
            LinearGradient(colors: [.clear, shade], startPoint: .leading, endPoint: .trailing).frame(width: 26)
        }
    }

    private func columnView(_ column: TorahScrollColumn, letterSize: CGFloat) -> some View {
        let accessibilitySide: TiqqunSide = display == .scroll ? .written : .pointed
        let peekedRowIndex: Int? =
            display == .scroll && peekedRow?.columnNumber == column.number ? peekedRow?.rowIndex : nil
        let rowPress: ((Int) -> Void)? =
            display == .both
            ? nil
            : { rowIndex in
                self.pressRow(columnNumber: column.number, rowIndex: rowIndex)
            }
        return HStack(alignment: .top, spacing: letterSize * 1.6) {
            ForEach(display.sides, id: \.self) { side in
                TiqqunColumnSideView(
                    column: column, side: side, letterSize: letterSize, ink: ink,
                    preferences: viewModel.preferencesSnapshot,
                    exposesAccessibilityRows: side == accessibilitySide,
                    peekedRow: peekedRowIndex,
                    onRowPress: rowPress)
            }
        }
        .background(
            GeometryReader { geometry in
                Color.clear
                    .preference(
                        key: TiqqunColumnPositionKey.self,
                        value: [column.number: geometry.frame(in: .named(Self.parchmentSpace)).midX]
                    )
                    .preference(
                        key: TiqqunRowMetricsKey.self,
                        value: TiqqunRowMetrics(
                            rowZeroY: geometry.frame(in: .named(Self.verticalScrollSpace)).minY,
                            rowHeight: letterSize * TiqqunColumnSideView.rowHeight))
            }
        )
        .overlay(alignment: .trailing) {
            if column.number.isMultiple(of: Self.columnsPerSheet) {
                seam.offset(x: letterSize * 1.2)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("עמוד \(HebrewNumerals.letters(for: column.number))")
    }

    /// The sinew stitches that join one parchment sheet to the next.
    private var seam: some View {
        GeometryReader { geometry in
            Path { path in
                path.move(to: CGPoint(x: 1, y: 0))
                path.addLine(to: CGPoint(x: 1, y: geometry.size.height))
            }
            .stroke(ink.margin.opacity(0.5), style: StrokeStyle(lineWidth: 2, dash: [9, 8]))
        }
        .frame(width: 2)
        .accessibilityHidden(true)
    }

    private func load() async {
        loadFailed = false
        do {
            let layout = try TorahScrollLayout.bundled()
            let pesukim = try await viewModel.services.catalogService.segmentedPesukim(
                perekIDs: layout.requiredPerekIDs(for: unit))
            columns = layout.columns(
                for: unit, pesukimByPerek: pesukim, aliyahCustom: viewModel.preferencesSnapshot.aliyahCustom)
            loadFailed = columns?.isEmpty ?? true
        } catch {
            guard !Task.isCancelled else { return }
            loadFailed = true
        }
    }
}
