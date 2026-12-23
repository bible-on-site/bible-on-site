import Combine
import Foundation
import TanahFeatureState

@MainActor
final class ShellViewModel: ObservableObject {
    @Published private(set) var startupComplete = false
    @Published private(set) var navigationPath: [ShellRoute] = []
    @Published private(set) var navigationInFlight = false
    @Published private(set) var homeState: HomeFeaturedState = .idle
    @Published private(set) var preferencesSnapshot = ShellPreferenceSnapshot()
    @Published var indexPickerPresented = false

    let services: ShellServices
    private var startupTask: Task<Void, Never>?
    private var connectivityTask: Task<Void, Never>?
    private var homeObservationTask: Task<Void, Never>?
    private var starterObservationTask: Task<Void, Never>?
    private var settleTask: Task<Void, Never>?
    private var externalLinkArrivedBeforeStartup = false

    init(services: ShellServices) {
        self.services = services
    }

    static func production() -> ShellViewModel {
        ShellViewModel(services: ShellComposition.makeServices())
    }

    func start() {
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

    func activate(route: ShellRoute) {
        runNavigationCommand(.push(route))
    }

    func activate(tile: HomeTile) {
        switch tile.action {
        case .openIndex:
            indexPickerPresented = true
        case .route(let route):
            activate(route: route)
        }
    }

    func openFeaturedPerek() {
        guard case .resolved(let presentation) = homeState else {
            return
        }
        activate(route: .calendarReader(AppLinkTarget(perekID: presentation.perekID)))
    }

    func selectIndexedPerek(_ perekID: Int) {
        indexPickerPresented = false
        activate(route: .calendarReader(AppLinkTarget(perekID: perekID)))
    }

    func retryFeaturedPerek() {
        Task {
            _ = await services.homeModel.loadFeatured()
        }
    }

    func refreshHome() {
        preferencesSnapshot = services.preferences.load()
        Task {
            _ = await services.homeModel.loadFeatured()
        }
    }

    func goBack() {
        runNavigationCommand(.pop)
    }

    func goHome() {
        runNavigationCommand(.popToRoot)
    }

    func handleOpenURL(_ url: URL) {
        guard let target = DeepLinkParser.parseAppLink(url) else {
            return
        }
        Task {
            if !startupComplete {
                externalLinkArrivedBeforeStartup = true
                await services.restorationController.discard()
                await services.navigationCoordinator.restore(stack: [], pendingAppLink: nil)
            }
            let admission = await services.navigationCoordinator.receiveAppLink(target)
            await synchronizeNavigation()
            if let generation = admission.generation, admission.action == .performed {
                scheduleSettle(generation: generation)
            }
        }
    }

    func scenePhaseDidChange(isActive: Bool) {
        guard !isActive else {
            return
        }
        Task {
            await persistNavigation()
        }
    }

    private func runStartup() async {
        if !externalLinkArrivedBeforeStartup,
            let restored = await services.restorationController.restore()
        {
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
        navigationPath = state.stack
        navigationInFlight = state.navigationInFlight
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
    func navigationPresentationDidSettle() {
        settleTask?.cancel()
        settleTask = Task {
            let state = await services.navigationCoordinator.state()
            guard state.navigationInFlight, let generation = state.currentGeneration else {
                return
            }
            await completeSettledGeneration(generation)
        }
    }

    /// Synchronizes a right-edge/system Back pop after UIKit has already
    /// presented it; no second animated model transition is armed.
    func systemBackAlreadyPresented() {
        Task {
            await services.navigationCoordinator.systemPopAlreadyPresented()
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
                await homeStateDidChange(state)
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
                _ = await homeModel.loadFeatured()
            }
        }
    }
}
