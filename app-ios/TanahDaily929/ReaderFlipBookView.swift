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
                        showsSpineEdge: usesSpread && !accessibilityReduceMotion,
                        initialPasukNumber: initialPasukNumber(for: perekID),
                        onVisiblePasukChange: { pasukNumber in
                            viewModel.updateReaderVisiblePasuk(pasukNumber, forPerek: perekID)
                        },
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

    private func initialPasukNumber(for perekID: Int) -> Int? {
        viewModel.readerVisiblePasukByPerek[perekID] ?? (perekID == target.perekID ? target.pasukNumber : nil)
    }

    private func loadCatalog() async {
        guard catalog == nil else {
            return
        }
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
