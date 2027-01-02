import FlipBook
import SwiftUI
import TanahFeatureState

private struct ReadingUnitSectionRequest: Equatable {
    let unitID: Int?
    let haftaraCustom: String
    let aliyahCustom: String
}

/// One page of an alternative reading division. The primary pane renders the
/// ordered Torah reading followed by the Haftara variants visible for the
/// saved custom; the companion pane shows the deduplicated union of articles
/// covering the unit's perakim.
struct ReadingUnitFlipBookPageView: View {
    let unit: ReadingUnit?
    let pane: FlipBookPane
    let catalog: PerekCatalog?
    let initialAnchor: Int?
    let onVisibleAnchorChange: (Int) -> Void
    @ObservedObject var viewModel: ShellViewModel
    @State private var sections: [ReadingUnitTextSection]?
    @State private var loadFailed = false
    @State private var canTrackVisibleAnchor: Bool
    @State private var tiqqunPresented = false

    init(
        unit: ReadingUnit?,
        pane: FlipBookPane,
        catalog: PerekCatalog?,
        initialAnchor: Int?,
        onVisibleAnchorChange: @escaping (Int) -> Void,
        viewModel: ShellViewModel
    ) {
        self.unit = unit
        self.pane = pane
        self.catalog = catalog
        self.initialAnchor = initialAnchor
        self.onVisibleAnchorChange = onVisibleAnchorChange
        self.viewModel = viewModel
        _canTrackVisibleAnchor = State(initialValue: initialAnchor == nil)
    }

    private var referenceResolver: ReadingReferenceResolver {
        ReadingReferenceResolver(catalog: catalog)
    }

    private var sectionRequest: ReadingUnitSectionRequest {
        ReadingUnitSectionRequest(
            unitID: unit?.unitID,
            haftaraCustom: viewModel.preferencesSnapshot.haftaraCustom,
            aliyahCustom: viewModel.preferencesSnapshot.aliyahCustom
        )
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
        .environment(\.layoutDirection, .rightToLeft)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(pane == .primary ? "ReadingUnitPrimaryPane" : "ReadingUnitCompanionPane")
        .task(id: sectionRequest) {
            await loadSections(sectionRequest)
        }
    }

    private var header: some View {
        VStack(alignment: .trailing, spacing: 5) {
            if let unit {
                Text("פרשת \(unit.heading)")
                    .font(AppTypography.font(.title2, weight: .bold))
                    .foregroundStyle(HomeColors.primaryText)
                    .accessibilityIdentifier(
                        pane == .primary ? "ReadingUnitHeading" : "ReadingUnitCompanionHeading"
                    )
                let reference = referenceResolver.reference(for: unit.ranges)
                if !reference.isEmpty {
                    Text(reference)
                        .font(AppTypography.font(.subheadline))
                        .foregroundStyle(HomeColors.primaryText.opacity(0.68))
                        .accessibilityIdentifier("ReadingUnitReference")
                }
                if pane == .primary {
                    Button("תיקון קוראים") { tiqqunPresented = true }
                        .font(AppTypography.font(.subheadline, weight: .semibold))
                        .buttonStyle(.bordered)
                        .frame(minHeight: 44)
                        .accessibilityHint("פתיחת הפרשה בשורות ובעמודים של ספר תורה")
                        .accessibilityIdentifier("ReadingUnitTiqqun")
                        .fullScreenCover(isPresented: $tiqqunPresented) {
                            TiqqunReaderView(unit: unit, viewModel: viewModel)
                        }
                }
            } else {
                Text("יחידת הקריאה אינה זמינה")
                    .font(AppTypography.font(.title3, weight: .semibold))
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
                .font(AppTypography.font(.body))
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
                    .font(AppTypography.font(.title3, weight: .bold))
                    .foregroundStyle(HomeColors.blue)
                    .accessibilityIdentifier("\(automationPrefix)SectionTitle-\(section.key)")
                if !section.reference.isEmpty {
                    Text(section.reference)
                        .font(AppTypography.font(.footnote))
                        .foregroundStyle(HomeColors.primaryText.opacity(0.62))
                }
            }
            .frame(maxWidth: .infinity, alignment: .trailing)

            ForEach(section.blocks) { block in
                VStack(alignment: .trailing, spacing: 9) {
                    if section.showsPerekLabels, !block.source.isEmpty {
                        Text(block.source)
                            .font(AppTypography.font(.subheadline, weight: .semibold))
                            .foregroundStyle(HomeColors.primaryText.opacity(0.7))
                            .frame(maxWidth: .infinity, alignment: .trailing)
                            .padding(.top, 3)
                    }
                    ForEach(block.rows) { row in
                        ForEach(row.aliyahMarkers, id: \.self) { marker in
                            Text(marker)
                                .font(AppTypography.font(.subheadline, weight: .semibold))
                                .foregroundStyle(HomeColors.blue)
                                .frame(maxWidth: .infinity, alignment: .trailing)
                                .accessibilityIdentifier("ReadingUnitAliyahMarker-\(row.perekID)-\(row.number)")
                        }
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
        let size = scriptureFontSize * preferences.pasukFontFactor
        let prefix = "\(HebrewNumerals.letters(for: row.number))  "
        return AppTypography.scripture(row.reading(preferences: preferences), prefix: prefix, size: size)
            .font(AppTypography.fixedFont(size: size))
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
                .font(AppTypography.font(.title3, weight: .bold))
                .foregroundStyle(HomeColors.blue)
            if companionArticles.isEmpty {
                Text("אין מאמרים זמינים כרגע לפרקים הכלולים בפרשה.")
                    .font(AppTypography.font(.body))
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

    private func loadSections(_ request: ReadingUnitSectionRequest) async {
        guard pane == .primary, let unit, unit.unitID == request.unitID else { return }
        loadFailed = false
        do {
            var pesukimByPerek: [Int: [PerekPasuk]] = [:]
            for perekID in ReadingUnitTextFactory.requiredPerekIDs(for: unit, haftaraCustom: request.haftaraCustom) {
                pesukimByPerek[perekID] = try await viewModel.services.catalogService.pesukim(perekID: perekID)
                try Task.checkCancellation()
            }
            sections = ReadingUnitTextFactory.sections(
                for: unit,
                pesukimByPerek: pesukimByPerek,
                referenceResolver: referenceResolver,
                haftaraCustom: request.haftaraCustom,
                aliyahCustom: request.aliyahCustom
            )
        } catch {
            guard !Task.isCancelled else { return }
            sections = nil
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
