import SwiftUI
import TanahFeatureState
import TanahFlipBook

private struct ReaderPasukFramePreferenceKey: PreferenceKey {
    static var defaultValue: [Int: CGRect] {
        [:]
    }

    static func reduce(value: inout [Int: CGRect], nextValue: () -> [Int: CGRect]) {
        value.merge(nextValue()) { _, new in new }
    }
}

struct ReaderFlipBookPageView: View {
    let perekID: Int
    let pane: FlipBookPane
    let catalog: PerekCatalog?
    let showsSpineEdge: Bool
    let initialPasukNumber: Int?
    let onVisiblePasukChange: (Int) -> Void
    @ObservedObject var viewModel: ShellViewModel
    @State private var pesukim: [PerekPasuk]?
    @State private var loadFailed = false
    @State private var canTrackVisiblePasuk: Bool

    init(
        perekID: Int,
        pane: FlipBookPane,
        catalog: PerekCatalog?,
        showsSpineEdge: Bool,
        initialPasukNumber: Int?,
        onVisiblePasukChange: @escaping (Int) -> Void,
        viewModel: ShellViewModel
    ) {
        self.perekID = perekID
        self.pane = pane
        self.catalog = catalog
        self.showsSpineEdge = showsSpineEdge
        self.initialPasukNumber = initialPasukNumber
        self.onVisiblePasukChange = onVisiblePasukChange
        self.viewModel = viewModel
        _canTrackVisiblePasuk = State(initialValue: initialPasukNumber == nil)
    }

    private var entry: PerekCatalogEntry? {
        catalog?.perek(perekID)
    }

    private var starterSnapshot: GetStarterOperation.StarterSnapshot? {
        viewModel.starterSnapshot
    }

    private var source: String {
        entry?.source ?? "פרק \(HebrewNumerals.letters(for: perekID))"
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
                    canTrackVisiblePasuk,
                    let currentPasuk = ReaderScrollAnchorPolicy.currentPasuk(frames: frames)
                else {
                    return
                }
                onVisiblePasukChange(currentPasuk)
            }
            .onChange(of: pesukim != nil) { loaded in
                restoreInitialPasukIfNeeded(loaded: loaded, proxy: proxy)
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
        .accessibilityIdentifier(pane == .primary ? "ReaderPrimaryPane" : "ReaderCompanionPane")
        .task(id: perekID) {
            await loadPesukimIfNeeded()
        }
    }

    private func restoreInitialPasukIfNeeded(loaded: Bool, proxy: ScrollViewProxy) {
        guard pane == .primary,
            loaded,
            !canTrackVisiblePasuk,
            let initialPasukNumber
        else {
            return
        }
        guard pesukim?.contains(where: { $0.number == initialPasukNumber }) == true else {
            canTrackVisiblePasuk = true
            return
        }
        DispatchQueue.main.async {
            proxy.scrollTo(initialPasukNumber, anchor: .top)
            canTrackVisiblePasuk = true
        }
    }

    private var header: some View {
        VStack(alignment: .trailing, spacing: 5) {
            Text(source)
                .font(.title2.weight(.bold))
                .foregroundStyle(HomeColors.primaryText)
                .accessibilityIdentifier(pane == .primary ? "ReaderPerekSource" : "ReaderCompanionPerekSource")
            if let hebrewDate = entry?.hebrewDate, !hebrewDate.isEmpty {
                Text(hebrewDate)
                    .font(.subheadline)
                    .foregroundStyle(HomeColors.primaryText.opacity(0.68))
            }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
    }

    @ViewBuilder
    private var scriptureContent: some View {
        if let pesukim {
            LazyVStack(alignment: .trailing, spacing: 11) {
                ForEach(pesukim) { pasuk in
                    Text("\(HebrewNumerals.letters(for: pasuk.number))  \(pasuk.text)")
                        .font(.body)
                        .lineSpacing(7)
                        .multilineTextAlignment(.trailing)
                        .foregroundStyle(HomeColors.primaryText)
                        .frame(maxWidth: .infinity, alignment: .trailing)
                        .accessibilityIdentifier(pasuk.number == 1 ? "ReaderFirstPasuk" : "ReaderPasuk")
                        .id(pasuk.number)
                        .background(
                            GeometryReader { geometry in
                                Color.clear.preference(
                                    key: ReaderPasukFramePreferenceKey.self,
                                    value: [
                                        pasuk.number: geometry.frame(
                                            in: .named("ReaderPasukScroll")
                                        )
                                    ]
                                )
                            }
                        )
                }
            }
        } else if loadFailed {
            Text("טעינת הפרק נכשלה")
                .font(.body)
                .foregroundStyle(HomeColors.primaryText.opacity(0.75))
                .accessibilityIdentifier("ReaderPerekLoadFailure")
        } else {
            ProgressView("טוען את הפרק...")
                .frame(maxWidth: .infinity, alignment: .center)
                .padding(.top, 40)
                .accessibilityIdentifier("ReaderPerekLoading")
        }
    }

    private var companionArticles: [GetStarterOperation.StarterArticle] {
        StarterArticleCounting.articles(
            snapshot: starterSnapshot,
            perekID: perekID,
            activeHebrewDateNumber: viewModel.services.hebrewClock.todayDateNumber(),
            schedule: catalog?.schedule
        )
    }

    private var companionContent: some View {
        VStack(alignment: .trailing, spacing: 14) {
            Text("לימוד נלווה")
                .font(.title3.weight(.bold))
                .foregroundStyle(HomeColors.blue)
            if companionArticles.isEmpty {
                Text("הפירושים והמאמרים של הפרק נשארים מזווגים לדף הקריאה בחלון רחב.")
                    .font(.body)
                    .lineSpacing(6)
                    .multilineTextAlignment(.trailing)
                    .foregroundStyle(HomeColors.primaryText.opacity(0.78))
                if let header = entry?.header, !header.isEmpty {
                    Text(header)
                        .font(.subheadline)
                        .multilineTextAlignment(.trailing)
                        .foregroundStyle(HomeColors.primaryText.opacity(0.66))
                }
            } else {
                ForEach(companionArticles.prefix(4), id: \.id) { article in
                    companionArticle(article)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
        .accessibilityIdentifier("ReaderCompanionContent")
    }

    private func companionArticle(_ article: GetStarterOperation.StarterArticle) -> some View {
        VStack(alignment: .trailing, spacing: 5) {
            Text(article.name)
                .font(.headline)
                .multilineTextAlignment(.trailing)
                .foregroundStyle(HomeColors.primaryText)
            if let author = starterSnapshot?.authors.first(where: { $0.id == article.authorId }) {
                Text(author.name)
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(HomeColors.blue)
            }
            if let abstract = article.abstract, !abstract.isEmpty {
                Text(abstract)
                    .font(.subheadline)
                    .lineSpacing(5)
                    .multilineTextAlignment(.trailing)
                    .foregroundStyle(HomeColors.primaryText.opacity(0.72))
                    .lineLimit(4)
            }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
        .padding(12)
        .background(HomeColors.background)
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .accessibilityIdentifier("ReaderCompanionArticle")
    }

    private func loadPesukimIfNeeded() async {
        guard pane == .primary, pesukim == nil, !loadFailed else {
            return
        }
        do {
            pesukim = try await viewModel.services.catalogService.pesukim(perekID: perekID)
        } catch {
            loadFailed = true
        }
    }
}
