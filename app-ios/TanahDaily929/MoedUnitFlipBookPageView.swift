import SwiftUI
import TanahFeatureState
import TanahFlipBook

struct MoedUnitFlipBookPageView: View {
    let unit: MoedUnit
    let pane: FlipBookPane
    let catalog: PerekCatalog?
    let showsSpineEdge: Bool
    let initialAnchor: Int?
    @ObservedObject var viewModel: ShellViewModel
    @State private var sections: [ReadingUnitTextSection]?
    @State private var loadFailed = false
    @State private var canTrackVisibleAnchor = false

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    header
                    if pane == .primary {
                        scriptureContent
                    } else {
                        companionContent
                    }
                }
                .padding(.horizontal, 24)
                .padding(.vertical, 22)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .coordinateSpace(name: "ReaderPasukScroll")
            .onPreferenceChange(ReaderPasukFramePreferenceKey.self) { frames in
                guard pane == .primary, canTrackVisibleAnchor,
                    let anchor = ReaderScrollAnchorPolicy.currentPasuk(frames: frames)
                else { return }
                viewModel.updateReaderVisibleAnchor(anchor, forUnit: unit.id, readerKind: .moed)
            }
            .onChange(of: sections != nil) { loaded in
                if loaded {
                    restoreInitialAnchor(proxy)
                }
            }
        }
        .background(HomeColors.cardSurface)
        .overlay(alignment: pane == .primary ? .leading : .trailing) {
            Rectangle()
                .fill(HomeColors.primaryText.opacity(0.12))
                .frame(width: showsSpineEdge ? 1 : 0)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(pane == .primary ? "MoedPrimaryPane" : "MoedCompanionPane")
        .environment(\.layoutDirection, .rightToLeft)
        .task(id: catalog) {
            await loadScripture()
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(unit.name)
                .font(AppTypography.font(.title2, weight: .bold))
                .foregroundStyle(HomeColors.primaryText)
                .accessibilityIdentifier(pane == .primary ? "MoedUnitHeading" : "MoedCompanionHeading")
            MoedDateLabel(unit: unit)
            if pane == .primary, let summary = unit.summary, !summary.isEmpty {
                Text(summary)
                    .font(AppTypography.font(.body))
                    .foregroundStyle(HomeColors.primaryText.opacity(0.78))
            }
        }
    }

    @ViewBuilder
    private var scriptureContent: some View {
        if let sections {
            if sections.allSatisfy({ $0.blocks.allSatisfy(\.rows.isEmpty) }) {
                Text("אין טקסט זמין למועד זה בחבילת התוכן המקומית")
                    .accessibilityIdentifier("MoedScriptureUnavailable")
            } else {
                LazyVStack(spacing: 18) {
                    ForEach(sections) { section in
                        ReadingUnitScriptureSection(
                            section: section, automationPrefix: "Moed", preferences: viewModel.preferencesSnapshot
                        )
                    }
                }
            }
        } else if loadFailed {
            Text("טעינת קריאות המועד נכשלה")
                .accessibilityIdentifier("MoedScriptureFailure")
        } else {
            ProgressView("טוען את קריאות המועד...")
                .accessibilityIdentifier("MoedScriptureLoading")
        }
    }

    private var companionContent: some View {
        let articles = MoedReadingPresentation.articles(for: unit, snapshot: viewModel.starterSnapshot)
        return LazyVStack(alignment: .leading, spacing: 14) {
            Text("לימוד נלווה")
                .font(AppTypography.font(.title3, weight: .bold))
                .foregroundStyle(HomeColors.blue)
            if articles.isEmpty {
                Text("אין מאמרים זמינים כרגע למועד זה")
                    .accessibilityIdentifier("MoedArticlesUnavailable")
            } else {
                ForEach(articles, id: \.id) { article in
                    ReaderCompanionArticleCard(article: article, viewModel: viewModel)
                }
            }
        }
    }

    private func loadScripture() async {
        guard pane == .primary else { return }
        do {
            let loaded = try await MoedReadingPresentation.sections(
                for: unit,
                catalogService: viewModel.services.catalogService,
                referenceResolver: ReadingReferenceResolver(catalog: catalog)
            )
            guard !Task.isCancelled else { return }
            loadFailed = false
            sections = loaded
        } catch PerekCatalogServiceError.contentUnavailable {
            guard !Task.isCancelled else { return }
            sections = []
        } catch {
            guard !Task.isCancelled else { return }
            loadFailed = true
        }
    }

    private func restoreInitialAnchor(_ proxy: ScrollViewProxy) {
        if let initialAnchor,
            sections?.contains(where: { section in
                section.blocks.contains { block in block.rows.contains { $0.anchor == initialAnchor } }
            }) == true
        {
            DispatchQueue.main.async {
                proxy.scrollTo(initialAnchor, anchor: .top)
                canTrackVisibleAnchor = true
            }
        } else {
            canTrackVisibleAnchor = true
        }
    }
}
