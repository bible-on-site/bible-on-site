import SwiftUI
import TanahFeatureState
import TanahFlipBook

/// One page of an alternative reading division. The primary pane renders the
/// ordered Torah reading followed by the Haftara variants visible for the
/// saved custom; the companion pane shows the deduplicated union of articles
/// covering the unit's perakim.
struct ReadingUnitFlipBookPageView: View {
    let unit: ReadingUnit?
    let pane: FlipBookPane
    let catalog: PerekCatalog?
    let showsSpineEdge: Bool
    let initialAnchor: Int?
    let onVisibleAnchorChange: (Int) -> Void
    @ObservedObject var viewModel: ShellViewModel
    @State private var sections: [ReadingUnitTextSection]?
    @State private var loadFailed = false
    @State private var canTrackVisibleAnchor: Bool

    init(
        unit: ReadingUnit?,
        pane: FlipBookPane,
        catalog: PerekCatalog?,
        showsSpineEdge: Bool,
        initialAnchor: Int?,
        onVisibleAnchorChange: @escaping (Int) -> Void,
        viewModel: ShellViewModel
    ) {
        self.unit = unit
        self.pane = pane
        self.catalog = catalog
        self.showsSpineEdge = showsSpineEdge
        self.initialAnchor = initialAnchor
        self.onVisibleAnchorChange = onVisibleAnchorChange
        self.viewModel = viewModel
        _canTrackVisibleAnchor = State(initialValue: initialAnchor == nil)
    }

    private var referenceResolver: ReadingReferenceResolver {
        ReadingReferenceResolver(catalog: catalog)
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
            .onChange(of: sections != nil) { loaded in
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
        .accessibilityIdentifier(pane == .primary ? "ReadingUnitPrimaryPane" : "ReadingUnitCompanionPane")
        .task(id: unit?.unitID) {
            await loadSectionsIfNeeded()
        }
    }

    private var header: some View {
        VStack(alignment: .trailing, spacing: 5) {
            if let unit {
                Text("פרשת \(unit.heading)")
                    .font(.title2.weight(.bold))
                    .foregroundStyle(HomeColors.primaryText)
                    .accessibilityIdentifier(
                        pane == .primary ? "ReadingUnitHeading" : "ReadingUnitCompanionHeading"
                    )
                let reference = referenceResolver.reference(for: unit.ranges)
                if !reference.isEmpty {
                    Text(reference)
                        .font(.subheadline)
                        .foregroundStyle(HomeColors.primaryText.opacity(0.68))
                        .accessibilityIdentifier("ReadingUnitReference")
                }
            } else {
                Text("יחידת הקריאה אינה זמינה")
                    .font(.title3.weight(.semibold))
                    .foregroundStyle(HomeColors.primaryText.opacity(0.72))
                    .accessibilityIdentifier("ReadingUnitUnavailable")
            }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
    }

    @ViewBuilder
    private var scriptureContent: some View {
        if unit == nil {
            EmptyView()
        } else if let sections {
            LazyVStack(alignment: .trailing, spacing: 18) {
                ForEach(sections) { section in
                    ReadingUnitScriptureSection(
                        section: section, automationPrefix: "ReadingUnit", preferences: viewModel.preferencesSnapshot
                    )
                }
            }
        } else if loadFailed {
            Text("טעינת הפרשה נכשלה")
                .font(.body)
                .foregroundStyle(HomeColors.primaryText.opacity(0.75))
                .accessibilityIdentifier("ReadingUnitLoadFailure")
        } else {
            ProgressView("טוען את הפרשה...")
                .frame(maxWidth: .infinity, alignment: .center)
                .padding(.top, 40)
                .accessibilityIdentifier("ReadingUnitLoading")
        }
    }

}

struct ReadingUnitScriptureSection: View {
    let section: ReadingUnitTextSection
    let automationPrefix: String
    let preferences: ShellPreferenceSnapshot
    @ScaledMetric(relativeTo: .body) private var scriptureFontSize = 17.0

    var body: some View {
        VStack(alignment: .trailing, spacing: 10) {
            VStack(alignment: .trailing, spacing: 3) {
                Text(section.title)
                    .font(.title3.weight(.bold))
                    .foregroundStyle(HomeColors.blue)
                if !section.reference.isEmpty {
                    Text(section.reference)
                        .font(.footnote)
                        .foregroundStyle(HomeColors.primaryText.opacity(0.62))
                }
            }
            .frame(maxWidth: .infinity, alignment: .trailing)

            ForEach(section.blocks) { block in
                VStack(alignment: .trailing, spacing: 9) {
                    if section.showsPerekLabels, !block.source.isEmpty {
                        Text(block.source)
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(HomeColors.primaryText.opacity(0.7))
                            .frame(maxWidth: .infinity, alignment: .trailing)
                            .padding(.top, 3)
                    }
                    ForEach(block.rows) { row in
                        pasukRow(row)
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("\(automationPrefix)TextSection")
    }

    private func pasukRow(_ row: ReadingUnitPasukRow) -> some View {
        let text = row.displayText(preferences: preferences)
        return Text("\(HebrewNumerals.letters(for: row.number))  \(text)")
            .font(.system(size: scriptureFontSize * preferences.pasukFontFactor))
            .tracking(preferences.readingLetterSpacing)
            .lineSpacing(7)
            .multilineTextAlignment(.trailing)
            .foregroundStyle(HomeColors.primaryText)
            .frame(maxWidth: .infinity, alignment: .trailing)
            .accessibilityIdentifier("\(automationPrefix)\(row.anchor == 1 ? "FirstPasuk" : "Pasuk")")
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

}

extension ReadingUnitFlipBookPageView {
    private var companionArticles: [GetStarterOperation.StarterArticle] {
        guard let unit else {
            return []
        }
        return ReadingUnitArticleSelection.articles(
            snapshot: viewModel.starterSnapshot,
            unit: unit,
            haftaraCustom: viewModel.preferencesSnapshot.haftaraCustom
        )
    }

    private var companionContent: some View {
        VStack(alignment: .trailing, spacing: 14) {
            Text("לימוד נלווה")
                .font(.title3.weight(.bold))
                .foregroundStyle(HomeColors.blue)
            if companionArticles.isEmpty {
                Text("אין מאמרים זמינים כרגע לפרקים הכלולים בפרשה.")
                    .font(.body)
                    .lineSpacing(6)
                    .multilineTextAlignment(.trailing)
                    .foregroundStyle(HomeColors.primaryText.opacity(0.78))
            } else {
                ForEach(companionArticles, id: \.id) { article in
                    ReaderCompanionArticleCard(article: article, viewModel: viewModel)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
        .accessibilityIdentifier("ReadingUnitCompanionContent")
    }

    private func loadSectionsIfNeeded() async {
        guard pane == .primary,
            let unit,
            sections == nil,
            !loadFailed
        else {
            return
        }
        do {
            var pesukimByPerek: [Int: [PerekPasuk]] = [:]
            let haftaraCustom = viewModel.preferencesSnapshot.haftaraCustom
            for perekID in ReadingUnitTextFactory.requiredPerekIDs(for: unit, haftaraCustom: haftaraCustom) {
                pesukimByPerek[perekID] = try await viewModel.services.catalogService.pesukim(perekID: perekID)
            }
            sections = ReadingUnitTextFactory.sections(
                for: unit,
                pesukimByPerek: pesukimByPerek,
                referenceResolver: referenceResolver,
                haftaraCustom: haftaraCustom
            )
        } catch {
            loadFailed = true
        }
    }
}

extension ReadingUnitFlipBookPageView {
    fileprivate func restoreInitialAnchorIfNeeded(loaded: Bool, proxy: ScrollViewProxy) {
        guard pane == .primary,
            loaded,
            !canTrackVisibleAnchor,
            let initialAnchor
        else {
            return
        }
        let anchorExists =
            sections?.contains { section in
                section.blocks.contains { block in
                    block.rows.contains { $0.anchor == initialAnchor }
                }
            } ?? false
        guard anchorExists else {
            canTrackVisibleAnchor = true
            return
        }
        DispatchQueue.main.async {
            proxy.scrollTo(initialAnchor, anchor: .top)
            canTrackVisibleAnchor = true
        }
    }
}
