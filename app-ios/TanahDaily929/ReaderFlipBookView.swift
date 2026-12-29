import FlipBook
import SwiftUI
import TanahFeatureState

private enum ReadingDivisionLoadState {
    case idle
    case loading
    case loaded
    case unavailable
    case failed
}

struct ReaderFlipBookView: View {
    @StateObject private var recitationSelection = ReaderRecitationSelection()
    let target: ReaderTarget
    let readerKind: ReaderKind
    @ObservedObject var viewModel: ShellViewModel
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @ScaledMetric(relativeTo: .body) private var spreadWidth = ReaderSpreadPolicy.minimumSpreadWidth
    @State private var selectedUnitID: Int
    @State private var catalog: PerekCatalog?
    @State private var divisionCatalog: ReadingDivisionCatalog?
    @State private var divisionLoadState: ReadingDivisionLoadState = .idle
    @State private var turnController = FlipBookTurnController()
    @State private var cancelledTurnVisible = false
    @State private var companionPresented = false
    @State private var pendingCompanionRoute: ShellRoute?

    init(target: ReaderTarget, readerKind: ReaderKind, viewModel: ShellViewModel) {
        self.target = target
        self.readerKind = readerKind
        self.viewModel = viewModel
        _selectedUnitID = State(initialValue: target.unitID)
    }

    private var accessibilityReduceMotion: Bool { systemReduceMotion || ReaderMotionUITestOverride.isEnabled }

    private func usesSpread(availableWidth: Double) -> Bool {
        ReaderSpreadPolicy.usesSpread(
            widthClass: horizontalSizeClass == .regular ? .regular : .compact,
            usesAccessibilityLayout: dynamicTypeSize.usesAccessibilityLayout,
            availableWidth: availableWidth,
            scaledMinimumWidth: spreadWidth
        )
    }

    private var divisionID: ReadingDivisionID? {
        switch readerKind {
        case .parasha:
            return .parasha
        case .masora:
            return .masora
        case .calendar, .moed:
            return nil
        }
    }

    private var pages: [FlipBookPageDescriptor<Int>] {
        switch readerKind {
        case .calendar:
            return (1...929).map { FlipBookPageDescriptor(id: $0, hasCompanion: true) }
        case .parasha, .masora:
            return (divisionCatalog?.units ?? []).map { FlipBookPageDescriptor(id: $0.unitID, hasCompanion: true) }
        case .moed:
            let units = viewModel.moadimCatalog.moadim
            guard units.contains(where: { $0.id == selectedUnitID }) else {
                return []
            }
            return units.map { FlipBookPageDescriptor(id: $0.id, hasCompanion: true) }
        }
    }

    var body: some View {
        GeometryReader { geometry in
            let spread = usesSpread(availableWidth: geometry.size.width)
            readerContent(usesSpread: spread, availableWidth: geometry.size.width)
        }
    }

    private func readerContent(usesSpread: Bool, availableWidth: CGFloat) -> some View {
        VStack(spacing: 0) {
            if pages.isEmpty {
                readerStatusView
            } else {
                flipBookReader(usesSpread: usesSpread, availableWidth: availableWidth)

                if cancelledTurnVisible {
                    Text("ההיפוך בוטל")
                        .font(AppTypography.font(.footnote, weight: .semibold))
                        .foregroundStyle(HomeColors.blue)
                        .padding(.vertical, 4)
                        .accessibilityIdentifier("FlipBookTurnCancelled")
                }

                if readerKind == .calendar && viewModel.preferencesSnapshot.qriynotEnabled {
                    ReaderRecitationBar(viewModel: viewModel, perekID: selectedUnitID, selection: recitationSelection)
                }
                Divider()
                ReaderTurnControls(
                    readerKind: readerKind,
                    selectedUnitID: selectedUnitID,
                    firstUnitID: pages.first?.id,
                    lastUnitID: pages.last?.id,
                    turnController: turnController,
                    isBookmarked: viewModel.isBookmarked(selectedUnitID),
                    toggleBookmark: { viewModel.toggleBookmark(selectedUnitID) },
                    companionAction: compactCompanionAction(usesSpread: usesSpread),
                    direction: .rightToLeft
                )
            }
        }
        .background(HomeColors.background.ignoresSafeArea())
        .environment(\.layoutDirection, .rightToLeft)
        .sheet(isPresented: $companionPresented, onDismiss: openPendingCompanionRoute) {
            compactCompanionSheet
        }
        .task {
            await loadContent()
        }
        .onChange(of: target.unitID) { unitID in
            guard unitID != selectedUnitID else {
                return
            }
            selectedUnitID = unitID
        }
        .onChange(of: selectedUnitID) { _ in recitationSelection.pesukim = nil }
    }

    private func flipBookReader(usesSpread: Bool, availableWidth: CGFloat) -> some View {
        let configuration = FlipBookConfiguration.hebrew(
            usesSpread: usesSpread, reduceMotion: accessibilityReduceMotion)
        let identifier = accessibilityReduceMotion ? "ReaderFlipBookScroll" : "ReaderFlipBook"
        return FlipBookReader(
            pages: pages,
            selection: $selectedUnitID,
            configuration: configuration,
            turnController: turnController,
            restorationState: FlipBookRestorationState(
                pageIndex: restorationPageIndex,
                usesSpread: usesSpread
            ),
            appearance: FlipBookAppearance(
                accessibilityIdentifier: identifier,
                spineEdgeColor: HomeColors.primaryText.opacity(0.12)
            ),
            callbacks: FlipBookCallbacks(
                onTurnCompleted: { event in
                    cancelledTurnVisible = false
                    if let unitID = event.pageID.base as? Int {
                        viewModel.readerDidTurn(toUnit: unitID)
                    }
                },
                onTurnCancelled: { _ in
                    cancelledTurnVisible = true
                },
                onStateRestored: { _ in
                    cancelledTurnVisible = false
                }
            ),
            content: { unitID, pane in
                // Reapply the reading anchor after reflow without replacing the page-turn coordinator.
                readerPage(unitID: unitID, pane: pane)
                    .id(availableWidth.rounded())
            }
        )
    }

    private func showsCompactCompanionAccess(usesSpread: Bool) -> Bool {
        !usesSpread && pages.contains { $0.id == selectedUnitID && $0.hasCompanion }
    }

    private func compactCompanionAction(usesSpread: Bool) -> (() -> Void)? {
        guard showsCompactCompanionAccess(usesSpread: usesSpread) else { return nil }
        return {
            companionPresented = true
        }
    }

    private var compactCompanionSheet: some View {
        NavigationView {
            readerPage(unitID: selectedUnitID, pane: .companion)
                .navigationTitle("לימוד נלווה")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .navigationBarLeading) {
                        Button("סגירה") {
                            companionPresented = false
                        }
                        .accessibilityIdentifier("ReaderCompanionClose")
                    }
                }
        }
        .navigationViewStyle(.stack)
        .environment(\.openReaderArticle) { route in
            pendingCompanionRoute = route
            companionPresented = false
        }
        .environment(\.layoutDirection, .rightToLeft)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("ReaderCompanionSheet")
    }

    private func openPendingCompanionRoute() {
        if let pendingCompanionRoute {
            self.pendingCompanionRoute = nil
            viewModel.activate(route: pendingCompanionRoute)
        }
    }

}

extension ReaderFlipBookView {
    @ViewBuilder
    private func readerPage(unitID: Int, pane: FlipBookPane) -> some View {
        switch readerKind {
        case .calendar:
            calendarPage(unitID: unitID, pane: pane)
        case .parasha:
            ReadingUnitFlipBookPageView(
                unit: divisionCatalog?.unit(unitID),
                pane: pane,
                catalog: catalog,
                initialAnchor: initialAnchor(for: unitID),
                onVisibleAnchorChange: { anchor in
                    viewModel.updateReaderVisibleAnchor(anchor, forUnit: unitID, readerKind: readerKind)
                },
                viewModel: viewModel
            )
        case .masora:
            MasoraUnitFlipBookPageView(
                unit: divisionCatalog?.unit(unitID),
                pane: pane,
                initialAnchor: initialAnchor(for: unitID),
                onVisibleAnchorChange: { anchor in
                    viewModel.updateReaderVisibleAnchor(anchor, forUnit: unitID, readerKind: readerKind)
                },
                viewModel: viewModel
            )
        case .moed:
            if let unit = viewModel.moadimCatalog.moadim.first(where: { $0.id == unitID }) {
                MoedUnitFlipBookPageView(
                    unit: unit,
                    pane: pane,
                    catalog: catalog,
                    initialAnchor: initialAnchor(for: unitID),
                    viewModel: viewModel
                )
                .id(viewModel.moadimCatalog.revision)
            }
        }
    }

    private func calendarPage(unitID: Int, pane: FlipBookPane) -> some View {
        ReaderFlipBookPageView(
            perekID: unitID,
            pane: pane,
            catalog: catalog,
            isVisible: pane == .primary && unitID == selectedUnitID
                && viewModel.navigationPath.last == .calendarReader(target),
            initialPasukNumber: initialAnchor(for: unitID),
            highlightedPasukNumber: unitID == target.unitID ? target.pasukNumber : nil,
            studyDateNumber: target.studyDateNumber,
            pasukLinkCommand: pasukLinkCommand(for: unitID),
            recitationSelection: recitationSelection,
            onPasukLinkCommandDelivered: { viewModel.pasukLinkCommandDidDeliver(sequence: $0.sequence) },
            onVisiblePasukChange: { pasukNumber in
                viewModel.updateReaderVisiblePasuk(pasukNumber, forPerek: unitID)
            },
            viewModel: viewModel
        )
    }
}

extension ReaderFlipBookView {
    private var restorationPageIndex: Int {
        pages.firstIndex { $0.id == selectedUnitID } ?? 0
    }

    private func pasukLinkCommand(for unitID: Int) -> PasukLinkCommand? {
        guard readerKind == .calendar, unitID == target.unitID, let command = viewModel.pasukLinkCommand,
            command.perekID == unitID, command.pasukNumber == target.pasukNumber
        else { return nil }
        return command
    }

    private func initialAnchor(for unitID: Int) -> Int? {
        pasukLinkCommand(for: unitID)?.pasukNumber
            ?? viewModel.readerVisibleAnchor(forUnit: unitID, readerKind: readerKind)
            ?? (unitID == target.unitID ? target.pasukNumber : nil)
    }

    private func loadContent() async {
        if catalog == nil {
            do {
                catalog = try await viewModel.services.catalogService.loadCatalog(
                    todayDateNumber: viewModel.services.hebrewClock.todayDateNumber()
                )
            } catch {
                catalog = nil
            }
        }
        guard let divisionID, divisionCatalog == nil else {
            return
        }
        do {
            let loadedCatalog = try await viewModel.services.catalogService.readingDivisionCatalog(
                divisionID: divisionID
            )
            divisionCatalog = loadedCatalog
            divisionLoadState = loadedCatalog.units.isEmpty ? .unavailable : .loaded
        } catch let error as PerekCatalogServiceError {
            switch error {
            case .contentUnavailable, .catalogMissing:
                divisionLoadState = .unavailable
            case .malformedPasukContent:
                divisionLoadState = .failed
            }
        } catch {
            divisionLoadState = .failed
        }
    }
}

private struct ReadingDivisionStatusCopy {
    let loading: String
    let failure: String
    let unavailable: String
    let retryID: String
    let unavailableID: String
    let loadingID: String
}

extension ReaderFlipBookView {
    private var divisionStatusCopy: ReadingDivisionStatusCopy? {
        switch readerKind {
        case .parasha:
            return ReadingDivisionStatusCopy(
                loading: "טוען את חלוקת הפרשות...",
                failure: "טעינת חלוקת הפרשות נכשלה",
                unavailable: "חלוקת הפרשות אינה זמינה בחבילת התוכן המקומית",
                retryID: "ParashaDivisionRetry",
                unavailableID: "ParashaDivisionUnavailable",
                loadingID: "ParashaDivisionLoading"
            )
        case .masora:
            return ReadingDivisionStatusCopy(
                loading: "טוען את חלוקת המסורה...",
                failure: "טעינת חלוקת המסורה נכשלה",
                unavailable: "חלוקת המסורה אינה זמינה בחבילת התוכן המקומית",
                retryID: "MasoraDivisionRetry",
                unavailableID: "MasoraDivisionUnavailable",
                loadingID: "MasoraDivisionLoading"
            )
        case .calendar, .moed:
            return nil
        }
    }

    @ViewBuilder
    fileprivate var readerStatusView: some View {
        VStack(spacing: 12) {
            if let copy = divisionStatusCopy {
                switch divisionLoadState {
                case .idle, .loading:
                    ProgressView(copy.loading)
                        .accessibilityIdentifier(copy.loadingID)
                case .failed:
                    Text(copy.failure)
                        .font(AppTypography.font(.headline))
                        .foregroundStyle(HomeColors.primaryText)
                    Button("נסה שוב") {
                        divisionLoadState = .loading
                        Task {
                            await loadContent()
                        }
                    }
                    .buttonStyle(.borderedProminent)
                    .accessibilityIdentifier(copy.retryID)
                case .loaded, .unavailable:
                    Text(copy.unavailable)
                        .font(AppTypography.font(.headline))
                        .multilineTextAlignment(.center)
                        .foregroundStyle(HomeColors.primaryText)
                        .accessibilityIdentifier(copy.unavailableID)
                }
            } else if readerKind == .moed {
                Text("המועד אינו זמין בקטלוג")
                    .font(AppTypography.font(.headline))
                    .multilineTextAlignment(.center)
                    .foregroundStyle(HomeColors.primaryText)
                    .accessibilityIdentifier("MoedUnitUnavailable")
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .padding(32)
    }
}
