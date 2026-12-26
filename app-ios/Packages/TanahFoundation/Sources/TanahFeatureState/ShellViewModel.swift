import Combine
import Foundation
import TanahPlatform

@MainActor
public final class ShellViewModel: ObservableObject {
    @Published public private(set) var startupComplete = false
    @Published public private(set) var navigationPath: [ShellRoute] = []
    @Published public private(set) var navigationInFlight = false
    @Published public private(set) var pasukLinkReplay: PasukLinkReplay?
    @Published public private(set) var homeState: HomeFeaturedState = .idle
    @Published public private(set) var starterSnapshot: GetStarterOperation.StarterSnapshot?
    @Published public private(set) var moadimCatalog = MoadimCatalogState()
    @Published var bookmarkState: ShellBookmarkState
    @Published public private(set) var preferencesSnapshot = ShellPreferenceSnapshot() {
        didSet { recitation.applyPreferences(preferencesSnapshot) }
    }
    @Published public var indexPickerPresented = false
    public private(set) var readerVisibleAnchorByReaderKind: [ReaderKind: [Int: Int]] = [:]
    public let recitation: ReaderRecitationController
    /// Compatibility projection for the original calendar-reader contract.
    /// Division readers use the same in-memory mechanism keyed by their own
    /// unit IDs, so overlapping numeric IDs never collide across reader kinds.
    public var readerVisiblePasukByPerek: [Int: Int] { readerVisibleAnchorByReaderKind[.calendar] ?? [:] }

    public let services: ShellServices
    private var startupTask: Task<Void, Never>?
    private var connectivityTask: Task<Void, Never>?
    private var homeObservationTask: Task<Void, Never>?
    private var starterObservationTask: Task<Void, Never>?
    private var settleTask: Task<Void, Never>?
    private var systemBackBeginTask: Task<Void, Never>?
    public init(services: ShellServices, recitation: ReaderRecitationController? = nil) {
        self.services = services
        self.recitation = recitation ?? .live(catalog: services.catalogService)
        bookmarkState = ShellBookmarkState(entries: services.preferences.bookmarks.load())
    }

    public func start() {
        guard startupTask == nil else {
            return
        }
        startConnectivityForwarding()
        startHomeObservation()
        startStarterObservation()
        startupTask = Task {
            await runStartup()
        }
    }

    public func activate(route: ShellRoute) {
        runNavigationCommand(.push(route))
    }

    public func activateRoot(route: ShellRoute) {
        runNavigationCommand(.replaceWithRoot(route))
    }

    public func activate(tile: HomeTile) {
        switch tile.action {
        case .openIndex:
            indexPickerPresented = true
        case .route(let route):
            activate(route: route)
        }
    }

    public func openFeaturedPerek() {
        guard case .resolved(let presentation) = homeState else {
            return
        }
        activate(route: .calendarReader(.calendar(perekID: presentation.perekID)))
    }

    public func selectIndexedPerek(_ perekID: Int) {
        indexPickerPresented = false
        activate(route: .calendarReader(.calendar(perekID: perekID)))
    }

    public func retryFeaturedPerek() {
        Task {
            _ = await services.homeModel.loadFeatured()
        }
    }

    public func refreshHome() {
        preferencesSnapshot = services.preferences.load()
        Task {
            _ = await services.homeModel.loadFeatured()
        }
    }

    public func goBack() {
        runNavigationCommand(.pop)
    }

    public func goHome() {
        runNavigationCommand(.popToRoot)
    }

    public func handleOpenURL(_ url: URL) {
        guard let target = DeepLinkParser.parseAppLink(url) else {
            return
        }
        indexPickerPresented = false
        Task {
            let admission = await services.navigationCoordinator.receiveAppLink(target)
            await synchronizeNavigation()
            if let generation = admission.generation, admission.action == .performed {
                scheduleSettle(generation: generation)
            }
        }
    }

    public func scenePhaseDidChange(isActive: Bool) {
        guard isActive else {
            Task {
                await persistNavigation()
            }
            return
        }
        guard startupComplete else {
            return
        }
        refreshHome()
    }

    private func runStartup() async {
        if let restored = await services.restorationController.restore() {
            await services.navigationCoordinator.restore(
                stack: restored.stack,
                pendingAppLink: restored.pendingAppLink
            )
        }
        _ = await services.startupCoordinator.start()
        preferencesSnapshot = services.preferences.load()
        let generation = await services.navigationCoordinator.completeStartup()
        startupComplete = true
        await synchronizeNavigation()
        // The loading→home replacement is not an animated push, so its shell
        // transition settles as soon as the root state has been published.
        await completeSettledGeneration(generation)
        _ = await services.homeModel.loadFeatured()
    }

    private func runNavigationCommand(_ command: ShellNavigationCommand) {
        guard !navigationInFlight else {
            return
        }
        navigationInFlight = true
        Task {
            let admission = await services.navigationCoordinator.performUser(command)
            await synchronizeNavigation()
            if let generation = admission.generation, admission.action == .performed {
                scheduleSettle(generation: generation)
            }
        }
    }

    private func synchronizeNavigation() async {
        let state = await services.navigationCoordinator.state()
        applyLinkedPasukAnchors(in: state)
        recordLastLearntPerek(from: state.stack.last)
        navigationPath = state.stack
        navigationInFlight = state.navigationInFlight
        if !state.stack.contains(where: \.isReader) { readerVisibleAnchorByReaderKind.removeAll() }
        guard state.stack.last?.isReader != true else { return }
        if recitation.state != .idle || recitation.hint != nil { recitation.stop() }
    }
    public func updateReaderVisiblePasuk(_ pasukNumber: Int, forPerek perekID: Int) {
        updateReaderVisibleAnchor(pasukNumber, forUnit: perekID, readerKind: .calendar)
    }

    public func updateReaderVisibleAnchor(_ anchor: Int, forUnit unitID: Int, readerKind: ReaderKind) {
        guard readerVisibleAnchorByReaderKind[readerKind]?[unitID] != anchor else {
            return
        }
        readerVisibleAnchorByReaderKind[readerKind, default: [:]][unitID] = anchor
    }

    public func readerVisibleAnchor(forUnit unitID: Int, readerKind: ReaderKind) -> Int? {
        readerVisibleAnchorByReaderKind[readerKind]?[unitID]
    }

    private func scheduleSettle(generation: Int) {
        settleTask?.cancel()
        settleTask = Task {
            // UIKit normally reports didShow quickly. This is the specified
            // bounded fallback for a transition whose completion event never
            // arrives; it is not the ordinary interaction delay.
            try? await Task.sleep(nanoseconds: 1_500_000_000)
            guard !Task.isCancelled else {
                return
            }
            await completeSettledGeneration(generation)
        }
    }

    /// UIKit's didShow event is the real Navigated edge for the iOS 15 shell.
    public func navigationPresentationDidSettle() {
        settleTask?.cancel()
        settleTask = Task {
            let state = await services.navigationCoordinator.state()
            guard state.navigationInFlight, let generation = state.currentGeneration else {
                return
            }
            await completeSettledGeneration(generation)
        }
    }

    /// A completed in-reader page turn is already visible, so it retargets
    /// the canonical route without arming a shell transition. The compact
    /// shell applies that target in place instead of recreating the reader.
    public func readerDidTurn(toUnit unitID: Int) {
        Task {
            let changed = await services.navigationCoordinator.updateCurrentReaderTarget(
                ReaderTarget(unitID: unitID, studyDateNumber: navigationPath.last?.readerTarget?.studyDateNumber)
            )
            guard changed else {
                return
            }
            await synchronizeNavigation()
            await persistNavigation()
        }
    }

    private func completeSettledGeneration(_ generation: Int) async {
        let settled = await services.navigationCoordinator.navigationDidSettle(
            expectedGeneration: generation
        )
        await synchronizeNavigation()
        await persistNavigation()
        guard settled else {
            return
        }
        let state = await services.navigationCoordinator.state()
        if state.navigationInFlight, let nextGeneration = state.currentGeneration {
            scheduleSettle(generation: nextGeneration)
        }
    }

    private func persistNavigation() async {
        let state = await services.navigationCoordinator.state()
        await services.restorationController.save(state: state)
    }

    private func startConnectivityForwarding() {
        guard connectivityTask == nil else {
            return
        }
        let monitor = services.connectivityMonitor
        let recovery = services.recoveryCoordinator
        connectivityTask = Task {
            for await isOnline in monitor.updates() {
                await recovery.connectivityChanged(isOnline: isOnline)
            }
        }
    }

    private func startHomeObservation() {
        guard homeObservationTask == nil else {
            return
        }
        let homeModel = services.homeModel
        homeObservationTask = Task {
            for await state in homeModel.states() {
                homeStateDidChange(state)
            }
        }
    }

    private func homeStateDidChange(_ state: HomeFeaturedState) {
        homeState = state
    }

    private func startStarterObservation() {
        guard starterObservationTask == nil else {
            return
        }
        let starterService = services.starterService
        let homeModel = services.homeModel
        starterObservationTask = Task {
            for await state in starterService.states() where state.isLoaded {
                starterSnapshot = state.snapshot
                _ = await homeModel.loadFeatured()
            }
        }
    }

    public func observeMoadimCatalog() async {
        for await state in services.moadimService.states() {
            moadimCatalog = state
        }
    }
}

extension ShellViewModel {
    /// Marks UIKit's platform-driven Back transition as active before user or
    /// dependent navigation can interleave with its completion reconciliation.
    public func systemBackDidBegin(poppedRoute: ShellRoute) {
        navigationInFlight = true
        let beginTask = Task {
            _ = await services.navigationCoordinator.systemPopDidBegin(
                poppedRoute: poppedRoute
            )
            await synchronizeNavigation()
        }
        systemBackBeginTask = beginTask
    }

    /// Synchronizes a right-edge/system Back pop after UIKit has already
    /// presented it; no second animated model transition is armed.
    public func systemBackAlreadyPresented() {
        let beginTask = systemBackBeginTask
        Task {
            if let beginTask {
                await beginTask.value
            }
            systemBackBeginTask = nil
            let settled = await services.navigationCoordinator.systemPopAlreadyPresented()
            await synchronizeNavigation()
            await persistNavigation()
            if settled {
                await scheduleFallbackForCurrentTransition()
            }
        }
    }

    /// Releases the platform Back settle gate when the interactive transition
    /// is cancelled and the original destination remains visible.
    public func systemBackCancelled() {
        let beginTask = systemBackBeginTask
        Task {
            if let beginTask {
                await beginTask.value
            }
            systemBackBeginTask = nil
            let settled = await services.navigationCoordinator.systemPopCancelled()
            await synchronizeNavigation()
            await persistNavigation()
            if settled {
                await scheduleFallbackForCurrentTransition()
            }
        }
    }

    private func scheduleFallbackForCurrentTransition() async {
        let state = await services.navigationCoordinator.state()
        if state.navigationInFlight, let generation = state.currentGeneration {
            scheduleSettle(generation: generation)
        }
    }
}

extension ShellViewModel {
    private func applyLinkedPasukAnchors(in state: ShellNavigationState) {
        let replay = state.pasukLinkReplay == pasukLinkReplay ? nil : state.pasukLinkReplay
        for (index, route) in state.stack.enumerated() {
            guard case .calendarReader(let target) = route, let pasuk = target.pasukNumber,
                !navigationPath.indices.contains(index) || navigationPath[index] != route
                    || (index == state.stack.count - 1 && replay?.target == target)
            else {
                continue
            }
            updateReaderVisiblePasuk(pasuk, forPerek: target.unitID)
        }
        if let replay { pasukLinkReplay = replay }
    }

    private func recordLastLearntPerek(from route: ShellRoute?) {
        guard case .calendarReader(let target) = route, target.unitID != preferencesSnapshot.lastLearntPerek else {
            return
        }
        updatePreferences { $0.lastLearntPerek = target.unitID }
    }

    public func openSearchDestination(_ destination: SearchDestination) {
        switch destination {
        case .home:
            goHome()
        case .index:
            indexPickerPresented = true
        case .route(let route):
            activate(route: route)
        }
    }

    public func updatePreferences(_ update: (inout ShellPreferenceSnapshot) -> Void) {
        let previous = preferencesSnapshot
        var updated = previous
        update(&updated)
        preferencesSnapshot = services.preferences.save(updated)
        if previous.perekToLoad != preferencesSnapshot.perekToLoad
            || (preferencesSnapshot.perekToLoad == .lastLearnt
                && previous.lastLearntPerek != preferencesSnapshot.lastLearntPerek)
        {
            Task { _ = await services.homeModel.loadFeatured() }
        }
    }
}
