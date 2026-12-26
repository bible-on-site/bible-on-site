import Foundation
import TanahPlatform

public enum SnapshotRefreshOutcome: Equatable, Sendable {
    case refreshed
    case unchanged
    case failed
}

public struct StarterSnapshotState: Equatable, Sendable {
    public let snapshot: GetStarterOperation.StarterSnapshot?
    public let isLoaded: Bool
    public let isFromCache: Bool
    public let revision: Int

    public init(
        snapshot: GetStarterOperation.StarterSnapshot? = nil,
        isLoaded: Bool = false,
        isFromCache: Bool = false,
        revision: Int = 0
    ) {
        self.snapshot = snapshot
        self.isLoaded = isLoaded
        self.isFromCache = isFromCache
        self.revision = revision
    }
}

/// Article-count behavior for the daily reading surface. A recurring
/// month/day override returns exactly one assigned article when the viewed
/// perek is the resolved perek of that date; ordinary per-perek counters are
/// otherwise index=perekId-1.
public enum StarterArticleCounting {
    public static func count(
        snapshot: GetStarterOperation.StarterSnapshot?,
        perekID: Int,
        activeHebrewMonth: Int?,
        activeHebrewDay: Int?
    ) -> Int {
        guard let snapshot else {
            return 0
        }
        if let activeHebrewMonth,
            let activeHebrewDay,
            snapshot.articleHebrewDateOverrides.contains(where: {
                $0.hebrewMonth == activeHebrewMonth && $0.hebrewDay == activeHebrewDay
            })
        {
            return 1
        }
        guard perekID >= 1, perekID <= snapshot.perekArticlesCounters.count else {
            return 0
        }
        return snapshot.perekArticlesCounters[perekID - 1]
    }

    /// Articles for the daily reading surface. A recurring override replaces
    /// the ordinary per-perek list only when the viewed perek is the schedule's
    /// resolved perek for the active Hebrew date.
    public static func articles(
        snapshot: GetStarterOperation.StarterSnapshot?,
        perekID: Int,
        activeHebrewDateNumber: Int?,
        schedule: PerekSchedule?,
        selectedHebrewDateNumber: Int? = nil
    ) -> [GetStarterOperation.StarterArticle] {
        guard let snapshot else {
            return []
        }
        if let schedule {
            for date in [selectedHebrewDateNumber, activeHebrewDateNumber].compactMap({ $0 }) {
                if let resolved = try? schedule.resolveDay(date), resolved.perekID == perekID,
                    let override = snapshot.articleHebrewDateOverrides.first(where: {
                        $0.hebrewMonth == (date / 100) % 100 && $0.hebrewDay == date % 100
                    })
                {
                    return snapshot.articles.filter { $0.id == override.articleId }.prefix(1).map { $0 }
                }
            }
        }
        return snapshot.articles
            .filter { $0.perekId == perekID }
            .sorted { $0.priority < $1.priority }
    }
}

/// Offline-first starter snapshot service. Disk cache reads never touch the
/// network, concurrent refresh callers share one task, failed refreshes keep
/// the last good in-memory and disk snapshots, and successful payloads publish
/// through an atomic cache write before load completion is reported.
public actor StarterSnapshotService {
    public typealias RevisionProbe = @Sendable () async throws -> String?
    public typealias SnapshotFetch = @Sendable () async throws -> GetStarterOperation.ResponseData
    public typealias CacheMaintenance = @Sendable () async throws -> Void

    private let cacheStore: any JSONSnapshotCacheStoring
    private let revisionProbe: RevisionProbe
    private let snapshotFetch: SnapshotFetch
    private let cacheMaintenance: CacheMaintenance
    private let diagnosticLogger: DiagnosticLogger

    private var state = StarterSnapshotState()
    private var continuations: [UUID: AsyncStream<StarterSnapshotState>.Continuation] = [:]
    private var refreshTask: Task<SnapshotRefreshOutcome, Never>?

    public init(
        cacheStore: any JSONSnapshotCacheStoring,
        revisionProbe: @escaping RevisionProbe,
        snapshotFetch: @escaping SnapshotFetch,
        cacheMaintenance: CacheMaintenance? = nil,
        diagnosticLogger: DiagnosticLogger = .noOp
    ) {
        self.cacheStore = cacheStore
        self.revisionProbe = revisionProbe
        self.snapshotFetch = snapshotFetch
        self.cacheMaintenance = cacheMaintenance ?? {}
        self.diagnosticLogger = diagnosticLogger
    }

    public nonisolated func states() -> AsyncStream<StarterSnapshotState> {
        AsyncStream { continuation in
            let id = UUID()
            Task {
                await self.addContinuation(continuation, id: id)
            }
            continuation.onTermination = { _ in
                Task {
                    await self.removeContinuation(id)
                }
            }
        }
    }

    public func currentState() -> StarterSnapshotState {
        state
    }

    /// Reads only the durable cache. A miss or malformed payload means no
    /// snapshot yet and never clears already-valid memory.
    @discardableResult
    public func loadCached() async -> Bool {
        if state.isLoaded {
            return true
        }
        do {
            guard let data = try await cacheStore.read() else {
                return false
            }
            let response = try GraphQLJSON.makeDecoder().decode(GetStarterOperation.ResponseData.self, from: data)
            apply(response.starter, fromCache: true)
            return true
        } catch {
            FeatureDiagnostics.logFailure(
                error,
                logger: diagnosticLogger,
                component: "starter-snapshot",
                action: "cache-load",
                detail: "degraded-empty"
            )
            return false
        }
    }

    /// Starts or joins the shared refresh. Probe failure deliberately falls
    /// back to the compatible full fetch, while full-fetch failure is log-only.
    public func refresh() async -> SnapshotRefreshOutcome {
        if let refreshTask {
            return await refreshTask.value
        }
        let task: Task<SnapshotRefreshOutcome, Never> = Task {
            await self.performRefresh()
        }
        refreshTask = task
        return await task.value
    }

    private func performRefresh() async -> SnapshotRefreshOutcome {
        // Match the legacy refresh gate: yield once so immediate concurrent
        // callers observe the published in-flight task instead of starting a
        // second network fetch behind a fast test double or cache write.
        await Task.yield()
        defer {
            refreshTask = nil
        }
        do {
            if await cachedSnapshotIsCurrent() {
                return .unchanged
            }
            let response = try await snapshotFetch()
            let encoded = try GraphQLJSON.makeEncoder().encode(response)
            await writeCacheBestEffort(encoded)
            await runCacheMaintenanceBestEffort()
            apply(response.starter, fromCache: false)
            return .refreshed
        } catch {
            FeatureDiagnostics.logFailure(
                error,
                logger: diagnosticLogger,
                component: "starter-snapshot",
                action: "refresh",
                detail: "kept-last-good"
            )
            return .failed
        }
    }

    private func cachedSnapshotIsCurrent() async -> Bool {
        guard let snapshot = state.snapshot,
            let cachedRevision = snapshot.revision
        else {
            return false
        }
        do {
            return try await revisionProbe() == cachedRevision && snapshot.perekIllustrationsSnapshotPresent
        } catch {
            FeatureDiagnostics.logFailure(
                error,
                logger: diagnosticLogger,
                component: "starter-snapshot",
                action: "revision-probe",
                detail: "fallback-full-refresh"
            )
            return false
        }
    }

    private func writeCacheBestEffort(_ encoded: Data) async {
        do {
            try await cacheStore.write(encoded)
        } catch {
            FeatureDiagnostics.logFailure(
                error,
                logger: diagnosticLogger,
                component: "starter-snapshot",
                action: "cache-save",
                detail: "best-effort-continue"
            )
        }
    }

    private func runCacheMaintenanceBestEffort() async {
        do {
            try await cacheMaintenance()
        } catch {
            FeatureDiagnostics.logFailure(
                error,
                logger: diagnosticLogger,
                component: "starter-snapshot",
                action: "cache-maintenance",
                detail: "best-effort-continue"
            )
        }
    }

    private func apply(_ snapshot: GetStarterOperation.StarterSnapshot, fromCache: Bool) {
        state = StarterSnapshotState(
            snapshot: snapshot,
            isLoaded: true,
            isFromCache: fromCache,
            revision: state.revision + 1
        )
        publish()
    }

    private func addContinuation(
        _ continuation: AsyncStream<StarterSnapshotState>.Continuation,
        id: UUID
    ) {
        continuations[id] = continuation
        continuation.yield(state)
    }

    private func removeContinuation(_ id: UUID) {
        continuations.removeValue(forKey: id)
    }

    private func publish() {
        for continuation in continuations.values {
            continuation.yield(state)
        }
    }
}
