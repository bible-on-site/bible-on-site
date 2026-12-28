import Foundation
import TanahPlatform

public struct MoedUnit: Equatable, Sendable {
    public let id: Int
    public let slug: String
    public let name: String
    public let summary: String?
    public let hebrewMonth: String?
    public let dateLabel: String?
    public let annualOrder: Int
    public let sections: [MoedSection]
    public let articleIDs: [Int]

    public init(
        id: Int,
        slug: String,
        name: String,
        summary: String?,
        hebrewMonth: String?,
        dateLabel: String?,
        annualOrder: Int,
        sections: [MoedSection],
        articleIDs: [Int]
    ) {
        self.id = id
        self.slug = slug
        self.name = name
        self.summary = summary
        self.hebrewMonth = hebrewMonth
        self.dateLabel = dateLabel
        self.annualOrder = annualOrder
        self.sections = sections
        self.articleIDs = articleIDs
    }
}

public struct MoedSection: Equatable, Sendable {
    public let id: Int
    public let label: String
    public let ranges: [MoedRange]
}

public struct MoedRange: Equatable, Sendable {
    public let id: Int
    public let perekIDStart: Int
    public let pasukStart: Int
    public let perekIDEnd: Int
    public let pasukEnd: Int
}

public struct MoadimCatalogState: Equatable, Sendable {
    public let moadim: [MoedUnit]
    public let isLoaded: Bool
    public let isFromCache: Bool
    public let revision: Int

    public init(moadim: [MoedUnit] = [], isLoaded: Bool = false, isFromCache: Bool = false, revision: Int = 0) {
        self.moadim = moadim
        self.isLoaded = isLoaded
        self.isFromCache = isFromCache
        self.revision = revision
    }
}

/// Offline-first moadim catalogue. Cache reads never touch the network, only
/// published moadim are exposed in annual order, concurrent refresh callers
/// share one task, and every catalogue replacement publishes a new revision.
public actor MoadimCatalogService {
    public typealias CatalogueFetch = @Sendable () async throws -> GetMoadimOperation.ResponseData

    private let cacheStore: any JSONSnapshotCacheStoring
    private let catalogueFetch: CatalogueFetch
    private let diagnosticLogger: DiagnosticLogger

    private var state = MoadimCatalogState()
    private var continuations: [UUID: AsyncStream<MoadimCatalogState>.Continuation] = [:]
    private var refreshTask: Task<SnapshotRefreshOutcome, Never>?

    public init(
        cacheStore: any JSONSnapshotCacheStoring,
        catalogueFetch: @escaping CatalogueFetch,
        diagnosticLogger: DiagnosticLogger = .noOp
    ) {
        self.cacheStore = cacheStore
        self.catalogueFetch = catalogueFetch
        self.diagnosticLogger = diagnosticLogger
    }

    public nonisolated func states() -> AsyncStream<MoadimCatalogState> {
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

    public func currentState() -> MoadimCatalogState {
        state
    }

    @discardableResult
    public func loadCached() async -> Bool {
        if state.isLoaded {
            return true
        }
        do {
            guard let data = try await cacheStore.read() else {
                return false
            }
            let response = try GraphQLJSON.makeDecoder().decode(GetMoadimOperation.ResponseData.self, from: data)
            apply(response.moadim, fromCache: true)
            return true
        } catch {
            FeatureDiagnostics.logFailure(
                error,
                logger: diagnosticLogger,
                component: "moadim-catalog",
                action: "cache-load",
                detail: "degraded-empty"
            )
            return false
        }
    }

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
        // Yield once so immediate concurrent callers join the published task.
        await Task.yield()
        defer {
            refreshTask = nil
        }
        do {
            let response = try await catalogueFetch()
            let encoded = try GraphQLJSON.makeEncoder().encode(response)
            do {
                try await cacheStore.write(encoded)
            } catch {
                FeatureDiagnostics.logFailure(
                    error,
                    logger: diagnosticLogger,
                    component: "moadim-catalog",
                    action: "cache-save",
                    detail: "best-effort-continue"
                )
            }
            apply(response.moadim, fromCache: false)
            return .refreshed
        } catch {
            FeatureDiagnostics.logFailure(
                error,
                logger: diagnosticLogger,
                component: "moadim-catalog",
                action: "refresh",
                detail: "kept-last-good"
            )
            return .failed
        }
    }

    private func apply(_ moadim: [MoedData], fromCache: Bool) {
        let units =
            moadim
            .filter(\.published)
            .sorted { first, second in
                if first.annualOrder == second.annualOrder {
                    return first.id < second.id
                }
                return first.annualOrder < second.annualOrder
            }
            .map(Self.unit(from:))
        state = MoadimCatalogState(
            moadim: units,
            isLoaded: true,
            isFromCache: fromCache,
            revision: state.revision + 1
        )
        publish()
    }

    private static func unit(from data: MoedData) -> MoedUnit {
        let sections = (data.sections ?? [])
            .sorted { $0.position < $1.position }
            .map { section in
                MoedSection(
                    id: section.id,
                    label: section.label,
                    ranges: (section.ranges ?? [])
                        .sorted { $0.position < $1.position }
                        .map {
                            MoedRange(
                                id: $0.id,
                                perekIDStart: $0.perekIdStart,
                                pasukStart: $0.pasukStart,
                                perekIDEnd: $0.perekIdEnd,
                                pasukEnd: $0.pasukEnd
                            )
                        }
                )
            }
        return MoedUnit(
            id: data.id,
            slug: data.slug,
            name: data.name,
            summary: data.summary,
            hebrewMonth: data.hebrewMonth,
            dateLabel: data.dateLabel,
            annualOrder: data.annualOrder,
            sections: sections,
            articleIDs: (data.articles ?? []).map(\.id)
        )
    }

    private func addContinuation(
        _ continuation: AsyncStream<MoadimCatalogState>.Continuation,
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
