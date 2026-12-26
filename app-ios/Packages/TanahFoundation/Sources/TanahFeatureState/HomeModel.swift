import Foundation
import TanahPlatform

public struct HomeFeaturedPresentation: Equatable, Sendable {
    public let perekID: Int
    public let isLastLearnt: Bool
    public let heading: String
    public let caption: String?
    public let actionTitle: String
    public let accessibilityDescription: String
    public let source: String
    public let glyph: String
    public let title: String
    public let verseCountText: String
    public let articleCountText: String
    public let articleCount: Int

    public init(
        perekID: Int,
        isLastLearnt: Bool,
        heading: String,
        caption: String?,
        actionTitle: String,
        accessibilityDescription: String,
        source: String,
        glyph: String,
        title: String,
        verseCountText: String,
        articleCountText: String,
        articleCount: Int
    ) {
        self.perekID = perekID
        self.isLastLearnt = isLastLearnt
        self.heading = heading
        self.caption = caption
        self.actionTitle = actionTitle
        self.accessibilityDescription = accessibilityDescription
        self.source = source
        self.glyph = glyph
        self.title = title
        self.verseCountText = verseCountText
        self.articleCountText = articleCountText
        self.articleCount = articleCount
    }
}

public enum HomeFeaturedState: Equatable, Sendable {
    case idle
    case loading
    case resolved(HomeFeaturedPresentation)
    case failed
}

public struct HomeModelDependencies: Sendable {
    public var catalogProvider: @Sendable () async throws -> PerekCatalog
    public var preferencesProvider: @Sendable () async -> ShellPreferenceSnapshot
    public var pasukCountProvider: @Sendable (Int) async throws -> Int
    public var starterStateProvider: @Sendable () async -> StarterSnapshotState
    public var todayDateNumberProvider: @Sendable () -> Int
    public var startupSettled: @Sendable () -> Void

    public init(
        catalogProvider: @escaping @Sendable () async throws -> PerekCatalog,
        preferencesProvider: @escaping @Sendable () async -> ShellPreferenceSnapshot,
        pasukCountProvider: @escaping @Sendable (Int) async throws -> Int,
        starterStateProvider: @escaping @Sendable () async -> StarterSnapshotState,
        todayDateNumberProvider: @escaping @Sendable () -> Int,
        startupSettled: @escaping @Sendable () -> Void
    ) {
        self.catalogProvider = catalogProvider
        self.preferencesProvider = preferencesProvider
        self.pasukCountProvider = pasukCountProvider
        self.starterStateProvider = starterStateProvider
        self.todayDateNumberProvider = todayDateNumberProvider
        self.startupSettled = startupSettled
    }
}

private struct HomeLoadSelection {
    let preferences: ShellPreferenceSnapshot
    let todayDateNumber: Int
    let perek: PerekCatalogEntry
    let isLastLearnt: Bool
    let todaysDailyPerekID: Int?
}

private struct HomePresentationInput {
    let perek: PerekCatalogEntry
    let isLastLearnt: Bool
    let verseCount: Int
    let starterState: StarterSnapshotState
    let todayDateNumber: Int
    let todaysDailyPerekID: Int?
}

/// Featured-perek home state machine. Selection re-reads preferences before
/// and after the local pasuk count read, matching the race-tolerant existing
/// home behavior; failure is terminal for that attempt and exposes retry.
public actor HomeModel {
    private let dependencies: HomeModelDependencies
    private let diagnosticLogger: DiagnosticLogger
    private var state = HomeFeaturedState.idle
    private var continuations: [UUID: AsyncStream<HomeFeaturedState>.Continuation] = [:]
    private var loadTask: Task<HomeFeaturedState, Never>?
    private var verseCountsByPerekID: [Int: Int] = [:]
    private var startupSettledSent = false

    public init(
        dependencies: HomeModelDependencies,
        diagnosticLogger: DiagnosticLogger = .noOp
    ) {
        self.dependencies = dependencies
        self.diagnosticLogger = diagnosticLogger
    }

    public nonisolated func states() -> AsyncStream<HomeFeaturedState> {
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

    public func currentState() -> HomeFeaturedState {
        state
    }

    /// Starts or joins one featured load. Concurrent activation therefore
    /// cannot duplicate local database reads or publish overlapping states.
    @discardableResult
    public func loadFeatured() async -> HomeFeaturedState {
        if let loadTask {
            return await loadTask.value
        }
        let task: Task<HomeFeaturedState, Never> = Task {
            await self.performLoad()
        }
        loadTask = task
        return await task.value
    }

    private func performLoad() async -> HomeFeaturedState {
        defer {
            loadTask = nil
        }
        let previouslyResolved = resolvedPresentation()
        if previouslyResolved == nil {
            publish(.loading)
        }
        do {
            while true {
                let selection = try await loadSelection()
                let starterState = await dependencies.starterStateProvider()
                if let existing = previouslyResolved,
                    existing.perekID == selection.perek.perekID,
                    existing.isLastLearnt == selection.isLastLearnt
                {
                    return publishResolution(
                        selection: selection,
                        verseCount: verseCountsByPerekID[selection.perek.perekID] ?? 0,
                        starterState: starterState
                    )
                }

                publish(.loading)
                let verseCount = try await dependencies.pasukCountProvider(selection.perek.perekID)
                verseCountsByPerekID[selection.perek.perekID] = verseCount
                let preferencesAfterRead = await dependencies.preferencesProvider()
                guard preferencesAfterRead == selection.preferences else {
                    continue
                }
                let finalStarterState = await dependencies.starterStateProvider()
                return publishResolution(
                    selection: selection,
                    verseCount: verseCount,
                    starterState: finalStarterState
                )
            }
        } catch {
            FeatureDiagnostics.logFailure(
                error,
                logger: diagnosticLogger,
                component: "home-featured",
                action: "load",
                detail: "retry-available"
            )
            publish(.failed)
            return state
        }
    }

    private func resolvedPresentation() -> HomeFeaturedPresentation? {
        guard case .resolved(let existing) = state else {
            return nil
        }
        return existing
    }

    private func loadSelection() async throws -> HomeLoadSelection {
        let preferences = await dependencies.preferencesProvider()
        let today = dependencies.todayDateNumberProvider()
        let catalog = try await dependencies.catalogProvider()
        let selection = catalog.homePerek(
            mode: preferences.perekToLoad,
            lastLearntPerek: preferences.lastLearntPerek,
            todayDateNumber: today
        )
        guard let perek = selection.perek else {
            throw PerekCatalogServiceError.catalogMissing
        }
        return HomeLoadSelection(
            preferences: preferences,
            todayDateNumber: today,
            perek: perek,
            isLastLearnt: selection.isLastLearnt,
            todaysDailyPerekID: (try? catalog.schedule.resolveDay(today))?.perekID
        )
    }

    private func publishResolution(
        selection: HomeLoadSelection,
        verseCount: Int,
        starterState: StarterSnapshotState
    ) -> HomeFeaturedState {
        let resolved = presentation(
            input: HomePresentationInput(
                perek: selection.perek,
                isLastLearnt: selection.isLastLearnt,
                verseCount: verseCount,
                starterState: starterState,
                todayDateNumber: selection.todayDateNumber,
                todaysDailyPerekID: selection.todaysDailyPerekID
            )
        )
        publish(.resolved(resolved))
        notifyStartupSettledOnce()
        return state
    }

    private func presentation(input: HomePresentationInput) -> HomeFeaturedPresentation {
        let viewedPerekIsTodaysDailyPerek = input.todaysDailyPerekID == input.perek.perekID
        let activeMonth = viewedPerekIsTodaysDailyPerek ? (input.todayDateNumber / 100) % 100 : nil
        let activeDay = viewedPerekIsTodaysDailyPerek ? input.todayDateNumber % 100 : nil
        let articleCount =
            input.starterState.isLoaded
            ? StarterArticleCounting.count(
                snapshot: input.starterState.snapshot,
                perekID: input.perek.perekID,
                activeHebrewMonth: activeMonth,
                activeHebrewDay: activeDay
            )
            : 0
        let articleLabel = input.isLastLearnt ? "מאמרים" : "מאמרים היום"
        let articleCountText =
            input.starterState.isLoaded
            ? "\(articleCount) \(articleLabel)"
            : "מאמרים בחיבור לרשת"
        let announcement = input.isLastLearnt ? "המשך לימוד בפרק האחרון" : "פתיחת הפרק היומי"
        return HomeFeaturedPresentation(
            perekID: input.perek.perekID,
            isLastLearnt: input.isLastLearnt,
            heading: input.isLastLearnt ? "הפרק האחרון שלמדתי" : "הפרק היומי",
            caption: input.isLastLearnt ? nil : "פותחים היום",
            actionTitle: input.isLastLearnt ? "המשך לימוד" : "לפרק של היום",
            accessibilityDescription: "\(announcement), \(input.perek.source)",
            source: input.perek.source,
            glyph: HebrewNumerals.letters(for: input.perek.perekNumber),
            title: input.perek.header,
            verseCountText: "\(input.verseCount) פסוקים",
            articleCountText: articleCountText,
            articleCount: articleCount
        )
    }

    private func notifyStartupSettledOnce() {
        guard !startupSettledSent else {
            return
        }
        startupSettledSent = true
        dependencies.startupSettled()
    }

    private func publish(_ newState: HomeFeaturedState) {
        state = newState
        for continuation in continuations.values {
            continuation.yield(newState)
        }
    }

    private func addContinuation(
        _ continuation: AsyncStream<HomeFeaturedState>.Continuation,
        id: UUID
    ) {
        continuations[id] = continuation
        continuation.yield(state)
    }

    private func removeContinuation(_ id: UUID) {
        continuations.removeValue(forKey: id)
    }
}
