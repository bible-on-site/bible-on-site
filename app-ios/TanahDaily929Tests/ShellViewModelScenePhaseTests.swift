import Foundation
import TanahFeatureState
import TanahPlatform
import XCTest

@MainActor
final class ShellViewModelScenePhaseTests: XCTestCase {
    nonisolated private static let firstDay = 5_780_0101
    nonisolated private static let secondDay = 5_780_0102

    func testPreferenceMutationPublishesAndUpdatesHomeTilesImmediately() throws {
        let suite = "shell-live-preferences-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let preferences = ShellPreferences(store: UserDefaultsPreferenceStore(defaults: defaults))
        let catalog = makeLearningDayCatalog()
        let home = HomeModel(
            dependencies: HomeModelDependencies(
                catalogProvider: { catalog },
                preferencesProvider: { preferences.load() },
                pasukCountProvider: { _ in 26 },
                starterStateProvider: { StarterSnapshotState() },
                todayDateNumberProvider: { Self.firstDay },
                startupSettled: {}
            ))
        let model = ShellViewModel(services: makeServices(homeModel: home, catalog: catalog, preferences: preferences))
        XCTAssertFalse(
            HomeTileCatalog.tiles(masoraMenuEnabled: model.preferencesSnapshot.masoraMenuEnabled)
                .contains { $0.action == .route(.masora) })
        model.updatePreferences { $0.masoraMenuEnabled = true }
        XCTAssertTrue(
            HomeTileCatalog.tiles(masoraMenuEnabled: model.preferencesSnapshot.masoraMenuEnabled)
                .contains { $0.action == .route(.masora) })
        XCTAssertTrue(preferences.load().masoraMenuEnabled)
    }

    func testBackgroundToActiveAfterTheLearningDayChangesReloadsFeaturedPerek() async throws {
        let todayBox = MutableDateNumberBox(initial: Self.firstDay)
        let catalog = makeLearningDayCatalog()
        let homeModel = HomeModel(
            dependencies: HomeModelDependencies(
                catalogProvider: { catalog },
                preferencesProvider: { ShellPreferenceSnapshot() },
                pasukCountProvider: { _ in 26 },
                starterStateProvider: { StarterSnapshotState() },
                todayDateNumberProvider: { todayBox.current() },
                startupSettled: {}
            )
        )
        let viewModel = ShellViewModel(
            services: makeServices(homeModel: homeModel, catalog: catalog)
        )

        viewModel.start()
        let startupFinished = await waitForShellCondition { viewModel.startupComplete }
        XCTAssertTrue(startupFinished)
        let firstResolved = await waitForShellCondition {
            guard case .resolved(let presentation) = viewModel.homeState else {
                return false
            }
            return presentation.perekID == 1
        }
        XCTAssertTrue(firstResolved)

        todayBox.set(Self.secondDay)
        viewModel.scenePhaseDidChange(isActive: false)
        viewModel.scenePhaseDidChange(isActive: true)

        let secondResolved = await waitForShellCondition {
            guard case .resolved(let presentation) = viewModel.homeState else {
                return false
            }
            return presentation.perekID == 2
        }
        XCTAssertTrue(secondResolved, "Returning active after dusk must reload the featured perek")
    }

    func testReaderVisiblePasukSurvivesNavigationUpdatesAndClearsAtHome() async throws {
        let catalog = makeLearningDayCatalog()
        let homeModel = HomeModel(
            dependencies: HomeModelDependencies(
                catalogProvider: { catalog },
                preferencesProvider: { ShellPreferenceSnapshot() },
                pasukCountProvider: { _ in 26 },
                starterStateProvider: { StarterSnapshotState() },
                todayDateNumberProvider: { Self.firstDay },
                startupSettled: {}
            )
        )
        let viewModel = ShellViewModel(
            services: makeServices(homeModel: homeModel, catalog: catalog)
        )

        viewModel.start()
        let startupFinished = await waitForShellCondition { viewModel.startupComplete }
        XCTAssertTrue(startupFinished)
        viewModel.activate(route: .calendarReader(.calendar(perekID: 1)))
        let readerPresented = await waitForShellCondition { viewModel.navigationPath.count == 1 }
        XCTAssertTrue(readerPresented)
        XCTAssertEqual(viewModel.preferencesSnapshot.lastLearntPerek, 1)
        viewModel.navigationPresentationDidSettle()
        let readerSettled = await waitForShellCondition { !viewModel.navigationInFlight }
        XCTAssertTrue(readerSettled)

        viewModel.updateReaderVisiblePasuk(8, forPerek: 1)
        XCTAssertEqual(viewModel.readerVisiblePasukByPerek[1], 8)
        viewModel.goHome()
        let homePresented = await waitForShellCondition { viewModel.navigationPath.isEmpty }
        XCTAssertTrue(homePresented)
        XCTAssertTrue(viewModel.readerVisiblePasukByPerek.isEmpty)
    }

    func testArticlePasukLinkOverridesRememberedPositionWithoutResettingSubsequentScroll() async throws {
        let catalog = makeLearningDayCatalog()
        let homeModel = HomeModel(
            dependencies: HomeModelDependencies(
                catalogProvider: { catalog },
                preferencesProvider: { ShellPreferenceSnapshot() },
                pasukCountProvider: { _ in 26 },
                starterStateProvider: { StarterSnapshotState() },
                todayDateNumberProvider: { Self.firstDay },
                startupSettled: {}
            )
        )
        let viewModel = ShellViewModel(services: makeServices(homeModel: homeModel, catalog: catalog))
        viewModel.start()
        let homeSettled = await waitForShellCondition { viewModel.startupComplete && !viewModel.navigationInFlight }
        XCTAssertTrue(homeSettled)

        let reader = ShellRoute.calendarReader(.calendar(perekID: 1))
        viewModel.activate(route: reader)
        let readerPresented = await waitForShellCondition { viewModel.navigationPath == [reader] }
        XCTAssertTrue(readerPresented)
        viewModel.navigationPresentationDidSettle()
        let readerSettled = await waitForShellCondition { !viewModel.navigationInFlight }
        XCTAssertTrue(readerSettled)
        viewModel.updateReaderVisiblePasuk(8, forPerek: 1)

        let article = ShellRoute.articleDetail(articleID: 42, perekID: 1, searchPhrase: nil)
        viewModel.activate(route: article)
        let articlePresented = await waitForShellCondition { viewModel.navigationPath.last == article }
        XCTAssertTrue(articlePresented)
        viewModel.navigationPresentationDidSettle()
        let articleSettled = await waitForShellCondition { !viewModel.navigationInFlight }
        XCTAssertTrue(articleSettled)
        XCTAssertEqual(viewModel.readerVisiblePasukByPerek[1], 8)

        viewModel.handleOpenURL(try XCTUnwrap(URL(string: "https://xn--febl3a.co.il/929/1?pasuk=3")))
        let linkedReader = ShellRoute.calendarReader(.calendar(perekID: 1, pasukNumber: 3))
        let linkPresented = await waitForShellCondition { viewModel.navigationPath == [reader, article, linkedReader] }
        XCTAssertTrue(linkPresented)
        XCTAssertEqual(viewModel.readerVisiblePasukByPerek[1], 3)

        viewModel.updateReaderVisiblePasuk(9, forPerek: 1)
        viewModel.navigationPresentationDidSettle()
        let linkSettled = await waitForShellCondition { !viewModel.navigationInFlight }
        XCTAssertTrue(linkSettled)
        XCTAssertEqual(viewModel.readerVisiblePasukByPerek[1], 9)
    }

    func testReaderVisibleAnchorsAreScopedByReaderKind() {
        let catalog = makeLearningDayCatalog()
        let homeModel = HomeModel(
            dependencies: HomeModelDependencies(
                catalogProvider: { catalog },
                preferencesProvider: { ShellPreferenceSnapshot() },
                pasukCountProvider: { _ in 26 },
                starterStateProvider: { StarterSnapshotState() },
                todayDateNumberProvider: { Self.firstDay },
                startupSettled: {}
            )
        )
        let viewModel = ShellViewModel(
            services: makeServices(homeModel: homeModel, catalog: catalog)
        )

        viewModel.updateReaderVisiblePasuk(8, forPerek: 1)
        viewModel.updateReaderVisibleAnchor(4, forUnit: 1, readerKind: .parasha)

        XCTAssertEqual(viewModel.readerVisiblePasukByPerek[1], 8)
        XCTAssertEqual(viewModel.readerVisibleAnchor(forUnit: 1, readerKind: .calendar), 8)
        XCTAssertEqual(viewModel.readerVisibleAnchor(forUnit: 1, readerKind: .parasha), 4)
    }

    private func makeLearningDayCatalog() -> PerekCatalog {
        PerekCatalog(
            entries: [
                makePerekCatalogEntry(perekID: 1, perekNumber: 1),
                makePerekCatalogEntry(perekID: 2, perekNumber: 2)
            ],
            schedule: makeSchedule(entries: [
                makeScheduleEntry(perekID: 1, cycle: 1, dateNumber: Self.firstDay),
                makeScheduleEntry(perekID: 2, cycle: 1, dateNumber: Self.secondDay)
            ]),
            displayCycle: 1
        )
    }

    private func makeServices(
        homeModel: HomeModel,
        catalog: PerekCatalog,
        preferences: ShellPreferences = ShellPreferences(store: StaticPreferenceStore())
    ) -> ShellServices {
        let starterService = StarterSnapshotService(
            cacheStore: MemoryJSONSnapshotStore(),
            revisionProbe: { nil },
            snapshotFetch: { throw OfflineShellTestError("starter fetch unavailable") }
        )
        let moadimService = MoadimCatalogService(
            cacheStore: MemoryJSONSnapshotStore(),
            catalogueFetch: { throw OfflineShellTestError("moadim fetch unavailable") }
        )
        return ShellServices(
            startupCoordinator: StartupCoordinator(
                dependencies: StartupBootstrapDependencies(
                    loadCatalog: { catalog },
                    initializeConfiguration: {},
                    loadPreferences: { ShellPreferenceSnapshot() },
                    startCloudSync: {},
                    reapplyPushPreferences: {},
                    reapplyReminder: {},
                    loadStarterCache: { false },
                    loadMoadimCache: { false },
                    refreshStarter: {},
                    refreshMoadim: {},
                    startConnectivityMonitoring: {}
                )
            ),
            navigationCoordinator: ShellNavigationCoordinator(),
            homeModel: homeModel,
            starterService: starterService,
            moadimService: moadimService,
            articleDetailLoader: ArticleDetailLoader { _ in throw URLError(.notConnectedToInternet) },
            catalogService: PerekCatalogService(openDatabase: {
                .unavailable(reason: .packagedSourceUnavailable, detail: "unused scene-phase fixture")
            }),
            restorationController: RouteRestorationController(store: MemoryRouteSnapshotStore()),
            recoveryCoordinator: ConnectivityRecoveryCoordinator(
                dependencies: ConnectivityRecoveryDependencies(
                    starterRefresh: {},
                    moadimRefresh: {},
                    pushPreferenceReapply: {},
                    reminderReapply: {}
                )
            ),
            connectivityMonitor: NetworkConnectivityMonitor(),
            hebrewClock: JerusalemHebrewClock(),
            preferences: preferences
        )
    }

    private func waitForShellCondition(
        timeoutNanoseconds: UInt64 = 1_000_000_000,
        condition: () -> Bool
    ) async -> Bool {
        let deadline = DispatchTime.now().uptimeNanoseconds + timeoutNanoseconds
        while DispatchTime.now().uptimeNanoseconds < deadline {
            if condition() {
                return true
            }
            try? await Task.sleep(nanoseconds: 5_000_000)
        }
        return condition()
    }
}

private final class MutableDateNumberBox: @unchecked Sendable {
    private let lock = NSLock()
    private var value: Int

    init(initial: Int) {
        value = initial
    }

    func current() -> Int {
        lock.lock()
        defer {
            lock.unlock()
        }
        return value
    }

    func set(_ value: Int) {
        lock.lock()
        self.value = value
        lock.unlock()
    }
}
