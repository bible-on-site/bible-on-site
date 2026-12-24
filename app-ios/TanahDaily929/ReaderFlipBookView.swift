import SwiftUI
import TanahFeatureState
import TanahFlipBook

struct ReaderFlipBookView: View {
    let target: AppLinkTarget
    @ObservedObject var viewModel: ShellViewModel
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.accessibilityReduceMotion) private var accessibilityReduceMotion
    @State private var selectedPerekID: Int
    @State private var catalog: PerekCatalog?
    @State private var starterSnapshot: GetStarterOperation.StarterSnapshot?
    @State private var turnController = FlipBookTurnController()
    @State private var cancelledTurnVisible = false

    init(target: AppLinkTarget, viewModel: ShellViewModel) {
        self.target = target
        self.viewModel = viewModel
        _selectedPerekID = State(initialValue: target.perekID)
    }

    private var usesSpread: Bool {
        horizontalSizeClass == .regular && !dynamicTypeSize.usesAccessibilityLayout
    }

    private var pages: [FlipBookPageDescriptor<Int>] {
        (1...929).map { FlipBookPageDescriptor(id: $0, hasCompanion: true) }
    }

    private var flipBookConfiguration: FlipBookConfiguration {
        var configuration = FlipBookConfiguration.hebrew(usesSpread: usesSpread)
        if accessibilityReduceMotion {
            configuration.transitionStyle = .scroll
        }
        return configuration
    }

    var body: some View {
        VStack(spacing: 0) {
            FlipBookReader(
                pages: pages,
                selection: $selectedPerekID,
                configuration: flipBookConfiguration,
                turnController: turnController,
                restorationState: FlipBookRestorationState(
                    pageIndex: target.perekID - 1,
                    usesSpread: usesSpread
                ),
                accessibilityIdentifier: "ReaderFlipBook",
                onTurnCompleted: { _ in
                    cancelledTurnVisible = false
                },
                onTurnCancelled: { _ in
                    cancelledTurnVisible = true
                },
                onRestorationStateChange: { state in
                    viewModel.readerDidTurn(toPerek: state.pageIndex + 1)
                },
                onStateRestored: { _ in
                    cancelledTurnVisible = false
                },
                content: { perekID, pane in
                    ReaderFlipBookPageView(
                        perekID: perekID,
                        pane: pane,
                        catalog: catalog,
                        starterSnapshot: starterSnapshot,
                        showsSpineEdge: usesSpread && !accessibilityReduceMotion,
                        viewModel: viewModel
                    )
                }
            )

            if cancelledTurnVisible {
                Text("ההיפוך בוטל")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(HomeColors.blue)
                    .padding(.vertical, 4)
                    .accessibilityIdentifier("FlipBookTurnCancelled")
            }

            Divider()
            turnControls
        }
        .background(HomeColors.background.ignoresSafeArea())
        .environment(\.layoutDirection, .rightToLeft)
        .task {
            await loadCatalog()
        }
        .onChange(of: target.perekID) { perekID in
            guard perekID != selectedPerekID else {
                return
            }
            selectedPerekID = perekID
        }
    }

    private var turnControls: some View {
        HStack(spacing: 14) {
            turnButton(
                title: "הפרק הקודם",
                automationID: "ReaderPreviousPerek",
                keyboardShortcut: .rightArrow,
                enabled: selectedPerekID > 1
            ) {
                turnController.turnBackward()
            }
            turnButton(
                title: "הפרק הבא",
                automationID: "ReaderNextPerek",
                keyboardShortcut: .leftArrow,
                enabled: selectedPerekID < 929
            ) {
                turnController.turnForward()
            }
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 10)
        .background(HomeColors.background)
    }

    private func turnButton(
        title: String,
        automationID: String,
        keyboardShortcut: KeyEquivalent,
        enabled: Bool,
        action: @escaping () -> Void
    ) -> some View {
        let systemImage = keyboardShortcut == .rightArrow ? "chevron.right" : "chevron.left"
        return Button(action: action) {
            Label(title, systemImage: systemImage)
                .font(.body.weight(.semibold))
                .foregroundStyle(enabled ? HomeColors.blue : HomeColors.primaryText.opacity(0.42))
                .frame(maxWidth: .infinity)
                .frame(minHeight: 44)
                .background(HomeColors.blue.opacity(enabled ? 0.14 : 0.07), in: Capsule())
        }
        .buttonStyle(ReaderTurnButtonStyle())
        .hoverEffect(.highlight)
        .keyboardShortcut(keyboardShortcut, modifiers: [])
        .disabled(!enabled)
        .accessibilityIdentifier(automationID)
    }

    private func loadCatalog() async {
        guard catalog == nil else {
            return
        }
        starterSnapshot = await viewModel.services.starterService.currentState().snapshot
        do {
            catalog = try await viewModel.services.catalogService.loadCatalog(
                todayDateNumber: viewModel.services.hebrewClock.todayDateNumber()
            )
        } catch {
            catalog = nil
        }
    }
}

private struct ReaderTurnButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .opacity(configuration.isPressed ? 0.62 : 1)
    }
}

private struct ReaderFlipBookPageView: View {
    let perekID: Int
    let pane: FlipBookPane
    let catalog: PerekCatalog?
    let starterSnapshot: GetStarterOperation.StarterSnapshot?
    let showsSpineEdge: Bool
    @ObservedObject var viewModel: ShellViewModel
    @State private var pesukim: [PerekPasuk]?
    @State private var loadFailed = false

    private var entry: PerekCatalogEntry? {
        catalog?.perek(perekID)
    }

    private var source: String {
        entry?.source ?? "פרק \(HebrewNumerals.letters(for: perekID))"
    }

    var body: some View {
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
        starterSnapshot?.articles
            .filter { $0.perekId == perekID }
            .sorted { $0.priority < $1.priority } ?? []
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
