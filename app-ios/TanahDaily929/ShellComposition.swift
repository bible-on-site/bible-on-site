import Foundation
import TanahFeatureState
import TanahPlatform

enum ShellCompositionError: Error {
    case invalidAPIEndpoint(String)
}

private struct UITestStarterSnapshotStore: JSONSnapshotCacheStoring {
    let data: Data

    func read() async throws -> Data? { data }

    func write(_ data: Data) async throws {
        throw CocoaError(.fileWriteNoPermission)
    }
}

private struct ShellCompositionRuntime {
    let diagnosticLogger: DiagnosticLogger
    let configuration: LayeredAppConfiguration
    let graphQLClients: ShellGraphQLClientProvider
    let applicationDataDirectory: URL
    let cachesDirectory: URL
    let catalogService: PerekCatalogService
    let preferenceStore: UserDefaultsPreferenceStore
    let preferences: ShellPreferences
    let clock: JerusalemHebrewClock
    let connectivityMonitor: NetworkConnectivityMonitor
    let usesUITestOfflineMode: Bool
    let uiTestHomePerekID: Int?
}

actor ShellGraphQLClientProvider {
    private let configuration: LayeredAppConfiguration
    private var clients: [TimeInterval: GraphQLOperationClient] = [:]

    init(configuration: LayeredAppConfiguration) {
        self.configuration = configuration
    }

    func client(timeout: TimeInterval) async throws -> GraphQLOperationClient {
        if let client = clients[timeout] {
            return client
        }
        let endpointText = await configuration.apiURL()
        guard let endpoint = URL(string: endpointText) else {
            throw ShellCompositionError.invalidAPIEndpoint(endpointText)
        }
        let sessionConfiguration = URLSessionConfiguration.ephemeral
        sessionConfiguration.timeoutIntervalForRequest = timeout
        sessionConfiguration.timeoutIntervalForResource = timeout
        let session = URLSession(configuration: sessionConfiguration)
        let transport = ApiSignedURLSessionTransport(session: session) {
            await self.configuration.apiSigningCredential()
        }
        let client = GraphQLOperationClient(endpoint: endpoint, transport: transport)
        clients[timeout] = client
        return client
    }
}

enum ShellComposition {
    static func makeServices() -> ShellServices {
        let runtime = makeRuntime()
        let starterService = makeStarterService(runtime: runtime)
        let moadimService = makeMoadimService(runtime: runtime)
        let dailyReminderCoordinator = makeDailyReminderCoordinator(runtime: runtime)
        let startupCoordinator = makeStartupCoordinator(
            runtime: runtime,
            starterService: starterService,
            moadimService: moadimService,
            dailyReminderCoordinator: dailyReminderCoordinator
        )
        let homeModel = makeHomeModel(runtime: runtime, starterService: starterService)
        let restorationController = makeRestorationController(runtime: runtime)
        let recoveryCoordinator = makeRecoveryCoordinator(
            starterService: starterService,
            moadimService: moadimService,
            dailyReminderCoordinator: dailyReminderCoordinator,
            usesUITestOfflineMode: runtime.usesUITestOfflineMode,
            diagnosticLogger: runtime.diagnosticLogger
        )
        return ShellServices(
            startupCoordinator: startupCoordinator,
            navigationCoordinator: ShellNavigationCoordinator(),
            homeModel: homeModel,
            starterService: starterService,
            moadimService: moadimService,
            articleDetailLoader: makeArticleDetailLoader(runtime: runtime),
            catalogService: runtime.catalogService,
            restorationController: restorationController,
            recoveryCoordinator: recoveryCoordinator,
            connectivityMonitor: runtime.connectivityMonitor,
            hebrewClock: runtime.clock,
            preferences: runtime.preferences,
            dailyReminderCoordinator: dailyReminderCoordinator
        )
    }
}

extension ShellComposition {
    private static func makeArticleDetailLoader(runtime: ShellCompositionRuntime) -> ArticleDetailLoader {
        ArticleDetailLoader { operation in
            guard !runtime.usesUITestOfflineMode else { throw URLError(.notConnectedToInternet) }
            let client = try await runtime.graphQLClients.client(timeout: 5)
            return try await client.execute(operation)
        }
    }

    private static func makeRuntime() -> ShellCompositionRuntime {
        let diagnosticLogger = ApplePlatformDiagnostics.makeLogger()
        let configuration = LayeredAppConfiguration()
        let applicationDataDirectory =
            FileManager.default.urls(
                for: .applicationSupportDirectory,
                in: .userDomainMask
            ).first ?? URL(fileURLWithPath: NSTemporaryDirectory(), isDirectory: true)
        let cachesDirectory =
            FileManager.default.urls(
                for: .cachesDirectory,
                in: .userDomainMask
            ).first ?? applicationDataDirectory
        let tanahDatabase = makeBundledDatabase(
            contract: BundledContentDatabaseContracts.tanahView,
            applicationDataDirectory: applicationDataDirectory,
            sourceVersion: packagedContentVersion(),
            diagnosticLogger: diagnosticLogger
        )
        let uiTestHomePerekID = ProcessInfo.processInfo.environment["TANAH_UI_TEST_HOME_PEREK_ID"]
            .flatMap(Int.init)
            .flatMap { (1...929).contains($0) ? $0 : nil }
        let preferenceStore = makePreferenceStore()
        return ShellCompositionRuntime(
            diagnosticLogger: diagnosticLogger,
            configuration: configuration,
            graphQLClients: ShellGraphQLClientProvider(configuration: configuration),
            applicationDataDirectory: applicationDataDirectory,
            cachesDirectory: cachesDirectory,
            catalogService: PerekCatalogService(bundledDatabase: tanahDatabase),
            preferenceStore: preferenceStore,
            preferences: ShellPreferences(store: preferenceStore),
            clock: JerusalemHebrewClock(),
            connectivityMonitor: NetworkConnectivityMonitor(),
            usesUITestOfflineMode: ProcessInfo.processInfo.environment["TANAH_UI_TEST_OFFLINE"] == "1",
            uiTestHomePerekID: uiTestHomePerekID
        )
    }

    private static func makePreferenceStore() -> UserDefaultsPreferenceStore {
        let environment = ProcessInfo.processInfo.environment
        guard let testStateID = environment["TANAH_UI_TEST_STATE_ID"],
            let defaults = UserDefaults(suiteName: "TanahDaily929UITests.\(testStateID)")
        else {
            return UserDefaultsPreferenceStore()
        }
        let store = UserDefaultsPreferenceStore(defaults: defaults)
        let masoraKey = ShellPreferences.masoraMenuEnabledKey
        if environment["TANAH_UI_TEST_MASORA_MENU_ENABLED"] == "1", store.boolIfPresent(forKey: masoraKey) == nil {
            store.setBool(true, forKey: masoraKey)
        }
        return store
    }

    private static func makeStarterService(runtime: ShellCompositionRuntime) -> StarterSnapshotService {
        let cacheStore: any JSONSnapshotCacheStoring
        if runtime.usesUITestOfflineMode,
            let fixture = ProcessInfo.processInfo.environment["TANAH_UI_TEST_STARTER_SNAPSHOT"]
        {
            cacheStore = UITestStarterSnapshotStore(data: Data(fixture.utf8))
        } else {
            cacheStore = FileJSONSnapshotCacheStore(
                fileURL: runtime.applicationDataDirectory.appendingPathComponent("starter_cache.json")
            )
        }
        return StarterSnapshotService(
            cacheStore: cacheStore,
            revisionProbe: {
                let client = try await runtime.graphQLClients.client(timeout: 2)
                return try await client.execute(GetStarterRevisionOperation()).starterRevision
            },
            snapshotFetch: {
                let client = try await runtime.graphQLClients.client(timeout: 5)
                return try await client.execute(GetStarterOperation())
            },
            cacheMaintenance: {
                // Article body cache adoption is a reader-slice concern. This
                // hook intentionally preserves the ordering seam without doing
                // Phase-later cache work.
            },
            diagnosticLogger: runtime.diagnosticLogger
        )
    }

    private static func makeMoadimService(runtime: ShellCompositionRuntime) -> MoadimCatalogService {
        MoadimCatalogService(
            cacheStore: FileJSONSnapshotCacheStore(
                fileURL: runtime.applicationDataDirectory.appendingPathComponent(
                    "moadim_cache.json",
                    isDirectory: false
                )
            ),
            catalogueFetch: {
                let client = try await runtime.graphQLClients.client(timeout: 5)
                return try await client.execute(GetMoadimOperation())
            },
            diagnosticLogger: runtime.diagnosticLogger
        )
    }

    private static func makeDailyReminderCoordinator(
        runtime: ShellCompositionRuntime
    ) -> DailyPerekReminderCoordinator {
        let env = ProcessInfo.processInfo.environment
        let scheduler: any DailyPerekReminderScheduling =
            if env["TANAH_UI_TEST_STATE_ID"] != nil,
                let mode = env["TANAH_UI_TEST_REMINDER_PERMISSION"].flatMap(StubDailyPerekReminderScheduler.Mode.init)
            {
                StubDailyPerekReminderScheduler(mode: mode)
            } else {
                UserNotificationDailyPerekScheduler()
            }
        return DailyPerekReminderCoordinator(
            scheduler: scheduler,
            preferences: runtime.preferences,
            stateStore: runtime.preferenceStore,
            catalogProvider: {
                try await runtime.catalogService.loadCatalog(todayDateNumber: runtime.clock.todayDateNumber())
            },
            jerusalemClock: runtime.clock,
            diagnosticLogger: runtime.diagnosticLogger
        )
    }

    private static func makeStartupCoordinator(
        runtime: ShellCompositionRuntime,
        starterService: StarterSnapshotService,
        moadimService: MoadimCatalogService,
        dailyReminderCoordinator: DailyPerekReminderCoordinator
    ) -> StartupCoordinator {
        StartupCoordinator(
            dependencies: StartupBootstrapDependencies(
                loadCatalog: {
                    try await runtime.catalogService.loadCatalog(todayDateNumber: runtime.clock.todayDateNumber())
                },
                initializeConfiguration: {
                    await runtime.configuration.initialize()
                },
                loadPreferences: {
                    runtime.preferences.load()
                },
                startCloudSync: {},
                reapplyPushPreferences: {},
                reapplyReminder: {
                    await dailyReminderCoordinator.applyEnabledPreference()
                },
                loadStarterCache: {
                    await starterService.loadCached()
                },
                loadMoadimCache: {
                    await moadimService.loadCached()
                },
                refreshStarter: {
                    guard !runtime.usesUITestOfflineMode else {
                        return
                    }
                    _ = await starterService.refresh()
                },
                refreshMoadim: {
                    guard !runtime.usesUITestOfflineMode else {
                        return
                    }
                    _ = await moadimService.refresh()
                },
                startConnectivityMonitoring: {
                    runtime.connectivityMonitor.start()
                }
            ),
            diagnosticLogger: runtime.diagnosticLogger
        )
    }

    private static func makeHomeModel(
        runtime: ShellCompositionRuntime,
        starterService: StarterSnapshotService
    ) -> HomeModel {
        HomeModel(
            dependencies: HomeModelDependencies(
                catalogProvider: {
                    try await runtime.catalogService.loadCatalog(todayDateNumber: runtime.clock.todayDateNumber())
                },
                preferencesProvider: {
                    let preferences = runtime.preferences.load()
                    guard let uiTestHomePerekID = runtime.uiTestHomePerekID else {
                        return preferences
                    }
                    return ShellPreferenceSnapshot(
                        perekToLoad: .lastLearnt,
                        lastLearntPerek: uiTestHomePerekID,
                        masoraMenuEnabled: preferences.masoraMenuEnabled,
                        haftaraCustom: preferences.haftaraCustom
                    )
                },
                pasukCountProvider: { perekID in
                    try await runtime.catalogService.pasukCount(perekID: perekID)
                },
                starterStateProvider: {
                    await starterService.currentState()
                },
                todayDateNumberProvider: {
                    runtime.clock.todayDateNumber()
                },
                startupSettled: {}
            ),
            diagnosticLogger: runtime.diagnosticLogger
        )
    }

    private static func makeRestorationController(runtime: ShellCompositionRuntime) -> RouteRestorationController {
        let testStateID = ProcessInfo.processInfo.environment["TANAH_UI_TEST_STATE_ID"]
        let fileName = testStateID.map { "ios_route_state_ui_\($0).json" } ?? "ios_route_state.json"
        return RouteRestorationController(
            store: FileRouteSnapshotStore(
                fileURL: runtime.cachesDirectory.appendingPathComponent(fileName, isDirectory: false)
            ),
            diagnosticLogger: runtime.diagnosticLogger
        )
    }

    private static func makeRecoveryCoordinator(
        starterService: StarterSnapshotService,
        moadimService: MoadimCatalogService,
        dailyReminderCoordinator: DailyPerekReminderCoordinator,
        usesUITestOfflineMode: Bool,
        diagnosticLogger: DiagnosticLogger
    ) -> ConnectivityRecoveryCoordinator {
        ConnectivityRecoveryCoordinator(
            dependencies: ConnectivityRecoveryDependencies(
                starterRefresh: {
                    guard !usesUITestOfflineMode else {
                        return
                    }
                    _ = await starterService.refresh()
                },
                moadimRefresh: {
                    guard !usesUITestOfflineMode else {
                        return
                    }
                    _ = await moadimService.refresh()
                },
                pushPreferenceReapply: {},
                reminderReapply: {
                    await dailyReminderCoordinator.applyEnabledPreference()
                }
            ),
            diagnosticLogger: diagnosticLogger
        )
    }

    private static func packagedContentVersion() -> PackagedContentVersion? {
        guard let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String,
            let build = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String
        else {
            return nil
        }
        return PackagedContentVersion(version: version, build: build)
    }

    private static func makeBundledDatabase(
        contract: BundledContentDatabaseContract,
        applicationDataDirectory: URL,
        sourceVersion: PackagedContentVersion?,
        diagnosticLogger: DiagnosticLogger
    ) -> BundledContentDatabase {
        do {
            return try BundledContentDatabase(
                contract: contract,
                applicationDataDirectory: applicationDataDirectory,
                resourceLocator: BundlePackagedResourceLocator(),
                sourceVersion: sourceVersion,
                diagnosticLogger: diagnosticLogger
            )
        } catch {
            preconditionFailure("Bundled content database contract must be valid")
        }
    }
}

extension ShellViewModel {
    static func production() -> ShellViewModel {
        let services = ShellComposition.makeServices()
        #if DEBUG
        let useFixture = ProcessInfo.processInfo.arguments.contains("-UITestRecitationFixture")
        #else
        let useFixture = false
        #endif
        return ShellViewModel(
            services: services, recitation: .live(catalog: services.catalogService, useFixture: useFixture))
    }
}
