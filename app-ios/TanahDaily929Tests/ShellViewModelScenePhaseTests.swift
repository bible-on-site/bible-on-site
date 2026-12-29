import Foundation
import TanahPlatform
import XCTest

@testable import TanahFeatureState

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
        let homeModel = makeHomeModel(catalog: catalog, todayDateNumberProvider: { todayBox.current() })
        let viewModel = ShellViewModel(services: makeServices(homeModel: homeModel, catalog: catalog))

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
        let homeModel = makeHomeModel(catalog: catalog)
        let track = try RecitationFixture.track()
        let recitation = ReaderRecitationController(
            source: { _, _ in track }, pesukim: { _ in RecitationFixture.pesukim },
            player: ClockRecitationAudioPlayer(now: { 0 }), ownership: nil
        )
        let viewModel = ShellViewModel(
            services: makeServices(homeModel: homeModel, catalog: catalog), recitation: recitation)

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
        await verifyArticleStopsRecitationAndPreservesAnchor(viewModel, recitation: recitation)
        viewModel.goHome()
        let homePresented = await waitForShellCondition { viewModel.navigationPath.isEmpty }
        XCTAssertTrue(homePresented)
        XCTAssertTrue(viewModel.readerVisiblePasukByPerek.isEmpty)
    }

    func testReopeningTheSamePasukLinkIssuesAFreshCommandAfterScrollingAway() async throws {
        let catalog = makeLearningDayCatalog()
        let homeModel = makeHomeModel(catalog: catalog)
        let viewModel = ShellViewModel(services: makeServices(homeModel: homeModel, catalog: catalog))
        viewModel.start()
        let started = await waitForShellCondition { viewModel.startupComplete && !viewModel.navigationInFlight }
        XCTAssertTrue(started)
        let url = try XCTUnwrap(URL(string: "tanah929://929/1?pasuk=19"))
        viewModel.handleOpenURL(url)
        let commandPresented = await waitForShellCondition { viewModel.pasukLinkCommand?.pasukNumber == 19 }
        XCTAssertTrue(commandPresented)
        let firstSequence = try XCTUnwrap(viewModel.pasukLinkCommand?.sequence)
        viewModel.navigationPresentationDidSettle()
        let settled = await waitForShellCondition { !viewModel.navigationInFlight }
        XCTAssertTrue(settled)
        let originalPath = viewModel.navigationPath

        for sequenceOffset in 1...2 {
            viewModel.updateReaderVisiblePasuk(5, forPerek: 1)
            viewModel.handleOpenURL(url)
            let expectedSequence = firstSequence + sequenceOffset
            let refreshed = await waitForShellCondition { viewModel.pasukLinkCommand?.sequence == expectedSequence }
            XCTAssertTrue(refreshed)
            XCTAssertEqual(viewModel.pasukLinkCommand?.pasukNumber, 19)
            XCTAssertEqual(viewModel.readerVisiblePasukByPerek[1], 5)
            XCTAssertEqual(viewModel.navigationPath, originalPath)
            XCTAssertFalse(viewModel.navigationInFlight)
        }
    }

    func testStaleVisiblePasukCannotSupersedeAFreshPasukLinkCommand() async throws {
        let catalog = makeLearningDayCatalog()
        let homeModel = makeHomeModel(catalog: catalog)
        let viewModel = ShellViewModel(services: makeServices(homeModel: homeModel, catalog: catalog))
        viewModel.start()
        let started = await waitForShellCondition { viewModel.startupComplete && !viewModel.navigationInFlight }
        XCTAssertTrue(started)
        viewModel.handleOpenURL(try XCTUnwrap(URL(string: "tanah929://929/1?pasuk=12")))
        let firstPresented = await waitForShellCondition { viewModel.pasukLinkCommand?.pasukNumber == 12 }
        XCTAssertTrue(firstPresented)
        let firstSequence = try XCTUnwrap(viewModel.pasukLinkCommand?.sequence)
        viewModel.navigationPresentationDidSettle()
        let firstSettled = await waitForShellCondition { !viewModel.navigationInFlight }
        XCTAssertTrue(firstSettled)
        viewModel.pasukLinkCommandDidDeliver(sequence: firstSequence)
        let firstDelivered = await waitForShellCondition { viewModel.pasukLinkCommand == nil }
        XCTAssertTrue(firstDelivered)
        viewModel.updateReaderVisiblePasuk(12, forPerek: 1)

        viewModel.handleOpenURL(try XCTUnwrap(URL(string: "tanah929://929/1?pasuk=19")))
        let retargeted = await waitForShellCondition { viewModel.pasukLinkCommand?.pasukNumber == 19 }
        XCTAssertTrue(retargeted)
        let retargetSequence = try XCTUnwrap(viewModel.pasukLinkCommand?.sequence)
        XCTAssertGreaterThan(retargetSequence, firstSequence)

        viewModel.updateReaderVisiblePasuk(12, forPerek: 1)

        XCTAssertEqual(viewModel.pasukLinkCommand?.pasukNumber, 19)
        XCTAssertEqual(viewModel.pasukLinkCommand?.sequence, retargetSequence)
        XCTAssertEqual(viewModel.navigationPath, [.calendarReader(.calendar(perekID: 1, pasukNumber: 19))])
        XCTAssertFalse(viewModel.navigationInFlight)
    }

    func testReaderVisibleAnchorsAreScopedByReaderKind() {
        let catalog = makeLearningDayCatalog()
        let homeModel = makeHomeModel(catalog: catalog)
        let viewModel = ShellViewModel(services: makeServices(homeModel: homeModel, catalog: catalog))

        viewModel.updateReaderVisiblePasuk(8, forPerek: 1)
        viewModel.updateReaderVisibleAnchor(4, forUnit: 1, readerKind: .parasha)

        XCTAssertEqual(viewModel.readerVisiblePasukByPerek[1], 8)
        XCTAssertEqual(viewModel.readerVisibleAnchor(forUnit: 1, readerKind: .calendar), 8)
        XCTAssertEqual(viewModel.readerVisibleAnchor(forUnit: 1, readerKind: .parasha), 4)
    }

    private func makeHomeModel(
        catalog: PerekCatalog, todayDateNumberProvider: @escaping @Sendable () -> Int = { Self.firstDay }
    ) -> HomeModel {
        HomeModel(
            dependencies: HomeModelDependencies(
                catalogProvider: { catalog }, preferencesProvider: { ShellPreferenceSnapshot() },
                pasukCountProvider: { _ in 26 }, starterStateProvider: { StarterSnapshotState() },
                todayDateNumberProvider: todayDateNumberProvider, startupSettled: {}
            )
        )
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
        preferences: ShellPreferences = ShellPreferences(store: StaticPreferenceStore()),
        dailyReminderCoordinator: DailyPerekReminderCoordinator? = nil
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
            preferences: preferences,
            dailyReminderCoordinator: dailyReminderCoordinator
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

extension ShellViewModelScenePhaseTests {
    func testReminderOptOutSurvivesPreferenceEditsDuringCancellation() async throws {
        let suite = "shell-reminder-opt-out-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let store = UserDefaultsPreferenceStore(defaults: defaults)
        let preferences = ShellPreferences(store: store)
        preferences.save(ShellPreferenceSnapshot(dailyPerekReminderEnabled: true))
        let gate = TestAsyncGate()
        let scheduler = RecordingReminderScheduler(cancelGate: gate)
        let catalog = makeLearningDayCatalog()
        let coordinator = DailyPerekReminderCoordinator(
            scheduler: scheduler, preferences: preferences, stateStore: store, catalogProvider: { catalog })
        let home = HomeModel(
            dependencies: HomeModelDependencies(
                catalogProvider: { catalog }, preferencesProvider: { preferences.load() },
                pasukCountProvider: { _ in 26 },
                starterStateProvider: { StarterSnapshotState() }, todayDateNumberProvider: { Self.firstDay },
                startupSettled: {}
            ))
        let services = makeServices(
            homeModel: home, catalog: catalog, preferences: preferences, dailyReminderCoordinator: coordinator)
        let model = ShellViewModel(services: services)
        model.refreshHome()
        model.setDailyPerekReminderEnabled(false)
        XCTAssertFalse(model.preferencesSnapshot.dailyPerekReminderEnabled)
        model.updatePreferences { $0.taamimMode = 2 }
        XCTAssertFalse(model.preferencesSnapshot.dailyPerekReminderEnabled)
        let cancelling = await waitForOfflineShellCondition { await scheduler.cancelAllCount == 1 }
        XCTAssertTrue(cancelling)
        XCTAssertTrue(model.dailyReminderChangeInFlight)
        model.updatePreferences { $0.masoraMenuEnabled = true }
        XCTAssertFalse(model.preferencesSnapshot.dailyPerekReminderEnabled)
        XCTAssertFalse(preferences.load().dailyPerekReminderEnabled)
        await gate.openGate()
        let completed = await waitForShellCondition { !model.dailyReminderChangeInFlight }
        XCTAssertTrue(completed)
        XCTAssertEqual(model.preferencesSnapshot, preferences.load())
        XCTAssertFalse(model.preferencesSnapshot.dailyPerekReminderEnabled)
        XCTAssertTrue(model.preferencesSnapshot.masoraMenuEnabled)
        XCTAssertEqual(model.preferencesSnapshot.taamimMode, 2)
    }

    func testArticlePasukLinkOverridesRememberedPositionWithoutResettingSubsequentScroll() async throws {
        let catalog = makeLearningDayCatalog()
        let homeModel = makeHomeModel(catalog: catalog)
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
        XCTAssertEqual(viewModel.pasukLinkCommand?.pasukNumber, 3)
        XCTAssertEqual(viewModel.readerVisiblePasukByPerek[1], 8)

        viewModel.updateReaderVisiblePasuk(9, forPerek: 1)
        viewModel.navigationPresentationDidSettle()
        let linkSettled = await waitForShellCondition { !viewModel.navigationInFlight }
        XCTAssertTrue(linkSettled)
        XCTAssertEqual(viewModel.readerVisiblePasukByPerek[1], 9)
    }

    private func verifyArticleStopsRecitationAndPreservesAnchor(
        _ viewModel: ShellViewModel, recitation: ReaderRecitationController
    ) async {
        recitation.start(perekID: 1)
        let playing = await waitForShellCondition { recitation.state == .playing }
        XCTAssertTrue(playing)
        let article = ShellRoute.articleDetail(articleID: 1, perekID: 1, searchPhrase: nil)
        viewModel.activate(route: article)
        let articlePresented = await waitForShellCondition { viewModel.navigationPath.last == article }
        XCTAssertTrue(articlePresented)
        XCTAssertEqual(recitation.state, .idle)
        XCTAssertEqual(viewModel.readerVisiblePasukByPerek[1], 8)
        viewModel.navigationPresentationDidSettle()
        let articleSettled = await waitForShellCondition { !viewModel.navigationInFlight }
        XCTAssertTrue(articleSettled)
        viewModel.goBack()
        let readerRestored = await waitForShellCondition { viewModel.navigationPath.last?.isReader == true }
        XCTAssertTrue(readerRestored)
        XCTAssertEqual(viewModel.readerVisiblePasukByPerek[1], 8)
        viewModel.navigationPresentationDidSettle()
        let restoredReaderSettled = await waitForShellCondition { !viewModel.navigationInFlight }
        XCTAssertTrue(restoredReaderSettled)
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
