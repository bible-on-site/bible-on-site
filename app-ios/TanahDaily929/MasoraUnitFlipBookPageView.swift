import SwiftUI
import TanahFeatureState
import TanahFlipBook

/// One segment-accurate masora unit. The reader deliberately hides canonical
/// chapter apparatus: no perek headings or chapter pasuk numbers, only the
/// continuous unit ordinal and mid-verse position marker when one applies.
struct MasoraUnitFlipBookPageView: View {
    @ScaledMetric(relativeTo: .body) private var scriptureFontSize = 17.0
    let unit: ReadingUnit?
    let pane: FlipBookPane
    let showsSpineEdge: Bool
    let initialAnchor: Int?
    let onVisibleAnchorChange: (Int) -> Void
    @ObservedObject var viewModel: ShellViewModel
    @State private var rows: [MasoraPasukRow]?
    @State private var loadFailed = false
    @State private var canTrackVisibleAnchor: Bool

    init(
        unit: ReadingUnit?,
        pane: FlipBookPane,
        showsSpineEdge: Bool,
        initialAnchor: Int?,
        onVisibleAnchorChange: @escaping (Int) -> Void,
        viewModel: ShellViewModel
    ) {
        self.unit = unit
        self.pane = pane
        self.showsSpineEdge = showsSpineEdge
        self.initialAnchor = initialAnchor
        self.onVisibleAnchorChange = onVisibleAnchorChange
        self.viewModel = viewModel
        _canTrackVisibleAnchor = State(initialValue: initialAnchor == nil)
    }

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .trailing, spacing: 14) {
                    header
                    if pane == .primary {
                        scriptureContent
                    } else {
                        companionContent
                    }
                }
                .padding(.horizontal, 24)
                .padding(.vertical, 22)
                .frame(maxWidth: .infinity, alignment: .trailing)
            }
            .coordinateSpace(name: "ReaderPasukScroll")
            .onPreferenceChange(ReaderPasukFramePreferenceKey.self) { frames in
                guard pane == .primary,
                    canTrackVisibleAnchor,
                    let currentAnchor = ReaderScrollAnchorPolicy.currentPasuk(frames: frames)
                else {
                    return
                }
                onVisibleAnchorChange(currentAnchor)
            }
            .onChange(of: rows != nil) { loaded in
                restoreInitialAnchorIfNeeded(loaded: loaded, proxy: proxy)
            }
        }
        .background(HomeColors.cardSurface)
        .overlay(alignment: pane == .primary ? .leading : .trailing) {
            Rectangle()
                .fill(HomeColors.primaryText.opacity(showsSpineEdge ? 0.12 : 0))
                .frame(width: 1)
        }
        .environment(\.layoutDirection, .rightToLeft)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(pane == .primary ? "MasoraUnitPrimaryPane" : "MasoraUnitCompanionPane")
        .task(id: unit?.unitID) {
            await loadRowsIfNeeded()
        }
    }

    private var header: some View {
        VStack(alignment: .trailing, spacing: 5) {
            if let unit {
                Text(unit.heading)
                    .font(AppTypography.font(.title2, weight: .bold))
                    .multilineTextAlignment(.trailing)
                    .foregroundStyle(HomeColors.primaryText)
                    .accessibilityIdentifier(
                        pane == .primary ? "MasoraUnitHeading" : "MasoraUnitCompanionHeading"
                    )
                if let closingBreak = unit.closingBreak {
                    Text(closingBreak.displayLabel)
                        .font(AppTypography.font(.subheadline))
                        .foregroundStyle(HomeColors.primaryText.opacity(0.68))
                        .accessibilityIdentifier(
                            pane == .primary ? "MasoraClosingBreak" : "MasoraCompanionClosingBreak"
                        )
                }
            } else {
                Text("יחידת המסורה אינה זמינה")
                    .font(AppTypography.font(.title3, weight: .semibold))
                    .foregroundStyle(HomeColors.primaryText.opacity(0.72))
                    .accessibilityIdentifier("MasoraUnitUnavailable")
            }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
    }

    @ViewBuilder
    private var scriptureContent: some View {
        if unit == nil {
            EmptyView()
        } else if let rows {
            if rows.isEmpty {
                Text("אין טקסט זמין ליחידה זו בחבילת התוכן המקומית")
                    .font(AppTypography.font(.body))
                    .multilineTextAlignment(.trailing)
                    .foregroundStyle(HomeColors.primaryText.opacity(0.75))
                    .accessibilityIdentifier("MasoraUnitEmpty")
            } else {
                LazyVStack(alignment: .trailing, spacing: 11) {
                    ForEach(rows) { row in
                        pasukRow(row)
                    }
                }
            }
        } else if loadFailed {
            Text("טעינת יחידת המסורה נכשלה")
                .font(AppTypography.font(.body))
                .foregroundStyle(HomeColors.primaryText.opacity(0.75))
                .accessibilityIdentifier("MasoraUnitLoadFailure")
        } else {
            ProgressView("טוען את יחידת המסורה...")
                .frame(maxWidth: .infinity, alignment: .center)
                .padding(.top, 40)
                .accessibilityIdentifier("MasoraUnitLoading")
        }
    }

    private func pasukRow(_ row: MasoraPasukRow) -> some View {
        let text = row.displayText(preferences: viewModel.preferencesSnapshot)
        return Text("\(row.positionMarker)  \(text)")
            .font(AppTypography.fixedFont(size: scriptureFontSize * viewModel.preferencesSnapshot.pasukFontFactor))
            .tracking(viewModel.preferencesSnapshot.readingLetterSpacing)
            .lineSpacing(7)
            .multilineTextAlignment(.trailing)
            .foregroundStyle(HomeColors.primaryText)
            .frame(maxWidth: .infinity, alignment: .trailing)
            .accessibilityIdentifier(row.anchor == 1 ? "MasoraUnitFirstPasuk" : "MasoraUnitPasuk")
            .id(row.anchor)
            .background(
                GeometryReader { geometry in
                    Color.clear.preference(
                        key: ReaderPasukFramePreferenceKey.self,
                        value: [
                            row.anchor: geometry.frame(in: .named("ReaderPasukScroll"))
                        ]
                    )
                }
            )
    }

    private var companionArticles: [GetStarterOperation.StarterArticle] {
        guard let unit else {
            return []
        }
        return ReadingUnitArticleSelection.articles(
            snapshot: viewModel.starterSnapshot,
            unit: unit
        )
    }

    private var companionContent: some View {
        VStack(alignment: .trailing, spacing: 14) {
            Text("לימוד נלווה")
                .font(AppTypography.font(.title3, weight: .bold))
                .foregroundStyle(HomeColors.blue)
            if companionArticles.isEmpty {
                Text("אין מאמרים זמינים כרגע לפרקים הכלולים ביחידה זו.")
                    .font(AppTypography.font(.body))
                    .lineSpacing(6)
                    .multilineTextAlignment(.trailing)
                    .foregroundStyle(HomeColors.primaryText.opacity(0.78))
            } else {
                ForEach(companionArticles.prefix(4), id: \.id) { article in
                    ReaderCompanionArticleCard(article: article, viewModel: viewModel)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
        .accessibilityIdentifier("MasoraUnitCompanionContent")
    }

    private func loadRowsIfNeeded() async {
        guard pane == .primary,
            let unit,
            rows == nil,
            !loadFailed
        else {
            return
        }
        do {
            let pesukimByPerek = try await viewModel.services.catalogService.segmentedPesukim(
                perekIDs: MasoraUnitTextFactory.requiredPerekIDs(for: unit)
            )
            rows = MasoraUnitTextFactory.rows(for: unit, pesukimByPerek: pesukimByPerek)
        } catch {
            loadFailed = true
        }
    }
}

extension MasoraUnitFlipBookPageView {
    fileprivate func restoreInitialAnchorIfNeeded(loaded: Bool, proxy: ScrollViewProxy) {
        guard pane == .primary,
            loaded,
            !canTrackVisibleAnchor,
            let initialAnchor
        else {
            return
        }
        guard rows?.contains(where: { $0.anchor == initialAnchor }) == true else {
            canTrackVisibleAnchor = true
            return
        }
        DispatchQueue.main.async {
            proxy.scrollTo(initialAnchor, anchor: .top)
            canTrackVisibleAnchor = true
        }
    }
}
