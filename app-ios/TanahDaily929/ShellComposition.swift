import Foundation
import TanahFeatureState
import TanahPlatform

enum ShellCompositionError: Error {
    case invalidAPIEndpoint(String)
}

/// XCUITest launch arguments enter UserDefaults as strings, so this typed
/// in-memory override keeps the hidden-menu preference test deterministic.
private final class UITestMasoraMenuPreferenceStore: KeyValuePreferenceStoring, @unchecked Sendable {
    private let base: any KeyValuePreferenceStoring

    init(base: any KeyValuePreferenceStoring) {
        self.base = base
    }

    func integerIfPresent(forKey key: String) -> Int? {
        base.integerIfPresent(forKey: key)
    }

    func boolIfPresent(forKey key: String) -> Bool? {
        if key == ShellPreferences.masoraMenuEnabledKey {
            return true
        }
        return base.boolIfPresent(forKey: key)
    }

    func stringIfPresent(forKey key: String) -> String? {
        base.stringIfPresent(forKey: key)
    }

    func setInteger(_ value: Int?, forKey key: String) {
        base.setInteger(value, forKey: key)
    }

    func setBool(_ value: Bool?, forKey key: String) {
        base.setBool(value, forKey: key)
    }
}

private struct ShellCompositionRuntime {
    let diagnosticLogger: DiagnosticLogger
    let configuration: LayeredAppConfiguration
    let graphQLClients: ShellGraphQLClientProvider
    let applicationDataDirectory: URL
    let cachesDirectory: URL
    let catalogService: PerekCatalogService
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
        let startupCoordinator = makeStartupCoordinator(
            runtime: runtime,
            starterService: starterService,
            moadimService: moadimService
        )
        let homeModel = makeHomeModel(runtime: runtime, starterService: starterService)
        let restorationController = makeRestorationController(runtime: runtime)
        let recoveryCoordinator = makeRecoveryCoordinator(
            starterService: starterService,
            moadimService: moadimService,
            usesUITestOfflineMode: runtime.usesUITestOfflineMode,
            diagnosticLogger: runtime.diagnosticLogger
        )
        return ShellServices(
            startupCoordinator: startupCoordinator,
            navigationCoordinator: ShellNavigationCoordinator(),
            homeModel: homeModel,
            starterService: starterService,
            moadimService: moadimService,
            catalogService: runtime.catalogService,
            restorationController: restorationController,
            recoveryCoordinator: recoveryCoordinator,
            connectivityMonitor: runtime.connectivityMonitor,
            hebrewClock: runtime.clock,
            preferences: runtime.preferences
        )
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
        let userDefaultsStore = UserDefaultsPreferenceStore()
        let preferenceStore: any KeyValuePreferenceStoring =
            ProcessInfo.processInfo.environment["TANAH_UI_TEST_MASORA_MENU_ENABLED"] == "1"
            ? UITestMasoraMenuPreferenceStore(base: userDefaultsStore)
            : userDefaultsStore
        return ShellCompositionRuntime(
            diagnosticLogger: diagnosticLogger,
            configuration: configuration,
            graphQLClients: ShellGraphQLClientProvider(configuration: configuration),
            applicationDataDirectory: applicationDataDirectory,
            cachesDirectory: cachesDirectory,
            catalogService: PerekCatalogService(bundledDatabase: tanahDatabase),
            preferences: ShellPreferences(store: preferenceStore),
            clock: JerusalemHebrewClock(),
            connectivityMonitor: NetworkConnectivityMonitor(),
            usesUITestOfflineMode: ProcessInfo.processInfo.environment["TANAH_UI_TEST_OFFLINE"] == "1",
            uiTestHomePerekID: uiTestHomePerekID
        )
    }

    private static func makeStarterService(runtime: ShellCompositionRuntime) -> StarterSnapshotService {
        StarterSnapshotService(
            cacheStore: FileJSONSnapshotCacheStore(
                fileURL: runtime.applicationDataDirectory.appendingPathComponent(
                    "starter_cache.json",
                    isDirectory: false
                )
            ),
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

    private static func makeStartupCoordinator(
        runtime: ShellCompositionRuntime,
        starterService: StarterSnapshotService,
        moadimService: MoadimCatalogService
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
                reapplyReminder: {},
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
                reminderReapply: {}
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
        ShellViewModel(services: ShellComposition.makeServices())
    }
}
