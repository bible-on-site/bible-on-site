import Foundation
import TanahPlatform

public enum StartupStage: String, Codable, Equatable, Sendable {
    case initializeConfiguration
    case loadPreferences
    case loadCatalog
    case loadStarterCache
    case loadMoadimCache

    var diagnosticToken: String {
        switch self {
        case .initializeConfiguration:
            return "initialize-configuration"
        case .loadPreferences:
            return "load-preferences"
        case .loadCatalog:
            return "load-catalog"
        case .loadStarterCache:
            return "load-starter-cache"
        case .loadMoadimCache:
            return "load-moadim-cache"
        }
    }
}

public struct StartupFailure: Equatable, Sendable {
    public let stage: StartupStage
    public let errorKind: String

    public init(stage: StartupStage, errorKind: String) {
        self.stage = stage
        self.errorKind = errorKind
    }
}

public struct StartupReport: Equatable, Sendable {
    public let catalog: PerekCatalog?
    public let starterCacheLoaded: Bool
    public let moadimCacheLoaded: Bool
    public let startupCompleted: Bool
    public let connectivityMonitoringStarted: Bool
    public let cloudSyncStarted: Bool
    public let pushReapplyStarted: Bool
    public let reminderReapplyStarted: Bool
    public let failure: StartupFailure?

    public init(
        catalog: PerekCatalog?,
        starterCacheLoaded: Bool,
        moadimCacheLoaded: Bool,
        startupCompleted: Bool,
        connectivityMonitoringStarted: Bool,
        cloudSyncStarted: Bool,
        pushReapplyStarted: Bool,
        reminderReapplyStarted: Bool,
        failure: StartupFailure?
    ) {
        self.catalog = catalog
        self.starterCacheLoaded = starterCacheLoaded
        self.moadimCacheLoaded = moadimCacheLoaded
        self.startupCompleted = startupCompleted
        self.connectivityMonitoringStarted = connectivityMonitoringStarted
        self.cloudSyncStarted = cloudSyncStarted
        self.pushReapplyStarted = pushReapplyStarted
        self.reminderReapplyStarted = reminderReapplyStarted
        self.failure = failure
    }
}

public struct StartupBootstrapDependencies: Sendable {
    public var loadCatalog: @Sendable () async throws -> PerekCatalog
    public var initializeConfiguration: @Sendable () async throws -> Void
    public var loadPreferences: @Sendable () async throws -> ShellPreferenceSnapshot
    public var startCloudSync: @Sendable () async -> Void
    public var reapplyPushPreferences: @Sendable () async -> Void
    public var reapplyReminder: @Sendable () async -> Void
    public var loadStarterCache: @Sendable () async throws -> Bool
    public var loadMoadimCache: @Sendable () async throws -> Bool
    public var refreshStarter: @Sendable () async -> Void
    public var refreshMoadim: @Sendable () async -> Void
    public var startConnectivityMonitoring: @Sendable () -> Void

    public init(
        loadCatalog: @escaping @Sendable () async throws -> PerekCatalog,
        initializeConfiguration: @escaping @Sendable () async throws -> Void,
        loadPreferences: @escaping @Sendable () async throws -> ShellPreferenceSnapshot,
        startCloudSync: @escaping @Sendable () async -> Void,
        reapplyPushPreferences: @escaping @Sendable () async -> Void,
        reapplyReminder: @escaping @Sendable () async -> Void,
        loadStarterCache: @escaping @Sendable () async throws -> Bool,
        loadMoadimCache: @escaping @Sendable () async throws -> Bool,
        refreshStarter: @escaping @Sendable () async -> Void,
        refreshMoadim: @escaping @Sendable () async -> Void,
        startConnectivityMonitoring: @escaping @Sendable () -> Void
    ) {
        self.loadCatalog = loadCatalog
        self.initializeConfiguration = initializeConfiguration
        self.loadPreferences = loadPreferences
        self.startCloudSync = startCloudSync
        self.reapplyPushPreferences = reapplyPushPreferences
        self.reapplyReminder = reapplyReminder
        self.loadStarterCache = loadStarterCache
        self.loadMoadimCache = loadMoadimCache
        self.refreshStarter = refreshStarter
        self.refreshMoadim = refreshMoadim
        self.startConnectivityMonitoring = startConnectivityMonitoring
    }
}

private struct BootstrapOutcome {
    var catalog: PerekCatalog?
    var starterCacheLoaded = false
    var moadimCacheLoaded = false
    var preferencesLoaded = false
    var failure: StartupFailure?
}

/// Cold-start bootstrap state machine. It starts catalog adoption immediately,
/// performs only the contractually required local waits, launches refresh and
/// later-phase integrations fire-and-forget in their specified order, and
/// always completes startup with connectivity monitoring active.
public actor StartupCoordinator {
    private let dependencies: StartupBootstrapDependencies
    private let diagnosticLogger: DiagnosticLogger
    private var bootstrapTask: Task<StartupReport, Never>?

    public init(
        dependencies: StartupBootstrapDependencies,
        diagnosticLogger: DiagnosticLogger = .noOp
    ) {
        self.dependencies = dependencies
        self.diagnosticLogger = diagnosticLogger
    }

    public func start() async -> StartupReport {
        if let bootstrapTask {
            return await bootstrapTask.value
        }
        let task: Task<StartupReport, Never> = Task {
            await self.performBootstrap()
        }
        bootstrapTask = task
        return await task.value
    }

    private func performBootstrap() async -> StartupReport {
        let catalogTask: Task<PerekCatalog, Error> = Task {
            try await self.dependencies.loadCatalog()
        }
        let outcome = await runRequiredLocalPipeline(catalogTask: catalogTask)

        dependencies.startConnectivityMonitoring()
        return StartupReport(
            catalog: outcome.catalog,
            starterCacheLoaded: outcome.starterCacheLoaded,
            moadimCacheLoaded: outcome.moadimCacheLoaded,
            startupCompleted: true,
            connectivityMonitoringStarted: true,
            cloudSyncStarted: outcome.preferencesLoaded,
            pushReapplyStarted: outcome.preferencesLoaded,
            reminderReapplyStarted: outcome.preferencesLoaded,
            failure: outcome.failure
        )
    }

    /// The contractually ordered local pipeline: configuration and preferences
    /// gate the fire-and-forget integrations, both cache reads overlap the
    /// catalog adoption exactly like the reference's Task.WhenAll gate, and
    /// network refresh starts only after every local read has completed. Any
    /// failure degrades to offline operation instead of failing startup.
    private func runRequiredLocalPipeline(
        catalogTask: Task<PerekCatalog, Error>
    ) async -> BootstrapOutcome {
        var outcome = BootstrapOutcome()
        var currentStage = StartupStage.initializeConfiguration

        do {
            try await dependencies.initializeConfiguration()
            currentStage = .loadPreferences
            _ = try await dependencies.loadPreferences()
            outcome.preferencesLoaded = true
            launchFireAndForget(dependencies.startCloudSync)
            launchFireAndForget(dependencies.reapplyPushPreferences)
            launchFireAndForget(dependencies.reapplyReminder)

            // Both cache reads launch before any of the three local reads is
            // awaited. They are unstructured tasks on purpose: a failure in
            // one read must never cancel or starve the others, whose
            // completion still populates the offline caches.
            let starterCacheTask: Task<Bool, Error> = Task {
                try await self.dependencies.loadStarterCache()
            }
            let moadimCacheTask: Task<Bool, Error> = Task {
                try await self.dependencies.loadMoadimCache()
            }

            currentStage = .loadCatalog
            outcome.catalog = try await catalogTask.value
            currentStage = .loadStarterCache
            outcome.starterCacheLoaded = try await starterCacheTask.value
            currentStage = .loadMoadimCache
            outcome.moadimCacheLoaded = try await moadimCacheTask.value

            // Network refresh starts only after every local snapshot read has
            // completed, so a slower disk read cannot overwrite fresher data.
            launchFireAndForget(dependencies.refreshStarter)
            launchFireAndForget(dependencies.refreshMoadim)
        } catch {
            outcome.failure = StartupFailure(
                stage: currentStage,
                errorKind: String(describing: type(of: error))
            )
            FeatureDiagnostics.logFailure(
                error,
                logger: diagnosticLogger,
                component: "startup",
                action: currentStage.diagnosticToken,
                detail: "proceed-offline"
            )
            Task {
                _ = try? await catalogTask.value
            }
        }
        return outcome
    }

    private func launchFireAndForget(_ operation: @escaping @Sendable () async -> Void) {
        Task {
            await operation()
        }
    }
}
