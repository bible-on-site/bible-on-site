import Foundation
import TanahCore
import TanahFeatureState
import XCTest

final class OfflineSnapshotServiceTests: XCTestCase {
    func testMalformedStarterCacheDegradesToMissWithoutThrowing() async {
        let store = MemoryJSONSnapshotStore(data: Data("corrupt".utf8))
        let recorder = DiagnosticWriteRecorder()
        let service = StarterSnapshotService(
            cacheStore: store,
            revisionProbe: { nil },
            snapshotFetch: { throw OfflineShellTestError() },
            diagnosticLogger: recorder.logger()
        )

        await xctAssertFalseAsync(await service.loadCached())
        let state = await service.currentState()
        XCTAssertFalse(state.isLoaded)
        XCTAssertTrue(recorder.writes().contains { $0.contains("starter-snapshot") })
    }

    func testStarterCacheRoundTripLoadsWithoutNetworkAndArticleCountingUsesCounters() async throws {
        var counts = Array(repeating: 0, count: 929)
        counts[153] = 4
        let cacheData = try encodedStarterCache(revision: "r1", articleCounts: counts)
        let service = StarterSnapshotService(
            cacheStore: MemoryJSONSnapshotStore(data: cacheData),
            revisionProbe: { nil },
            snapshotFetch: { throw OfflineShellTestError("network must not run") }
        )

        await xctAssertTrueAsync(await service.loadCached())
        let state = await service.currentState()
        XCTAssertTrue(state.isLoaded)
        XCTAssertTrue(state.isFromCache)
        XCTAssertEqual(state.snapshot?.revision, "r1")
        XCTAssertEqual(
            StarterArticleCounting.count(
                snapshot: state.snapshot,
                perekID: 154,
                activeHebrewMonth: nil,
                activeHebrewDay: nil
            ),
            4
        )
    }

    func testHebrewDateOverrideProducesExactlyOneArticleCount() throws {
        let snapshot = try makeStarterResponseData(
            revision: "r1",
            overrides: [ArticleHebrewDateOverrideFixture(month: 7, day: 15, articleID: 42)]
        ).starter
        XCTAssertEqual(
            StarterArticleCounting.count(
                snapshot: snapshot,
                perekID: 154,
                activeHebrewMonth: 7,
                activeHebrewDay: 15
            ),
            1
        )
        XCTAssertEqual(
            StarterArticleCounting.count(
                snapshot: snapshot,
                perekID: 154,
                activeHebrewMonth: 7,
                activeHebrewDay: 16
            ),
            0
        )
    }

    func testSuccessfulStarterRefreshWritesAtomicCacheBeforePublishingFreshState() async throws {
        let store = MemoryJSONSnapshotStore()
        let response = try makeStarterResponseData(revision: "fresh")
        let service = StarterSnapshotService(
            cacheStore: store,
            revisionProbe: { nil },
            snapshotFetch: { response }
        )

        let outcome = await service.refresh()

        XCTAssertEqual(outcome, .refreshed)
        let written = try await xctUnwrapAsync(await store.lastWrittenData)
        XCTAssertEqual(written, try GraphQLJSON.makeEncoder().encode(response))
        let state = await service.currentState()
        XCTAssertTrue(state.isLoaded)
        XCTAssertFalse(state.isFromCache)
        XCTAssertEqual(state.snapshot?.revision, "fresh")
        XCTAssertEqual(state.revision, 1)
    }

    func testFailedStarterRefreshIsLogOnlyAndKeepsLastGoodMemoryAndDiskSnapshot() async throws {
        let cacheData = try encodedStarterCache(revision: "cached")
        let store = MemoryJSONSnapshotStore(data: cacheData)
        let recorder = DiagnosticWriteRecorder()
        let service = StarterSnapshotService(
            cacheStore: store,
            revisionProbe: { nil },
            snapshotFetch: { throw OfflineShellTestError("offline") },
            diagnosticLogger: recorder.logger()
        )
        await xctAssertTrueAsync(await service.loadCached())

        let outcome = await service.refresh()

        XCTAssertEqual(outcome, .failed)
        let state = await service.currentState()
        XCTAssertEqual(state.snapshot?.revision, "cached")
        await xctAssertEqualAsync(await store.data, cacheData)
        XCTAssertTrue(recorder.writes().contains { $0.contains("kept-last-good") })
    }

    func testUnchangedRevisionProbeSkipsFullStarterPayloadOnlyForCurrentGenerationSnapshot() async throws {
        let cacheData = try encodedStarterCache(revision: "same", includeIllustrations: true)
        let recorder = OfflineShellEventRecorder()
        let service = StarterSnapshotService(
            cacheStore: MemoryJSONSnapshotStore(data: cacheData),
            revisionProbe: {
                await recorder.record("probe")
                return "same"
            },
            snapshotFetch: {
                await recorder.record("fetch")
                return try makeStarterResponseData(revision: "same")
            }
        )
        await xctAssertTrueAsync(await service.loadCached())

        await xctAssertEqualAsync(await service.refresh(), .unchanged)
        await xctAssertEqualAsync(await recorder.count(of: "probe"), 1)
        await xctAssertEqualAsync(await recorder.count(of: "fetch"), 0)
    }

    func testLegacyStarterSnapshotWithoutIllustrationGenerationFetchesEvenWhenRevisionMatches() async throws {
        let cacheData = try encodedStarterCache(revision: "same", includeIllustrations: false)
        let recorder = OfflineShellEventRecorder()
        let response = try makeStarterResponseData(revision: "same", includeIllustrations: true)
        let service = StarterSnapshotService(
            cacheStore: MemoryJSONSnapshotStore(data: cacheData),
            revisionProbe: { "same" },
            snapshotFetch: {
                await recorder.record("fetch")
                return response
            }
        )
        await xctAssertTrueAsync(await service.loadCached())

        await xctAssertEqualAsync(await service.refresh(), .refreshed)
        await xctAssertEqualAsync(await recorder.count(of: "fetch"), 1)
    }

    func testStarterProbeFailureFallsBackToCompatibleFullRefresh() async throws {
        let cacheData = try encodedStarterCache(revision: "cached")
        let recorder = OfflineShellEventRecorder()
        let service = StarterSnapshotService(
            cacheStore: MemoryJSONSnapshotStore(data: cacheData),
            revisionProbe: {
                await recorder.record("probe")
                throw OfflineShellTestError("probe offline")
            },
            snapshotFetch: {
                await recorder.record("fetch")
                return try makeStarterResponseData(revision: "fresh")
            }
        )
        await xctAssertTrueAsync(await service.loadCached())

        await xctAssertEqualAsync(await service.refresh(), .refreshed)
        await xctAssertEqualAsync(await recorder.count(of: "probe"), 1)
        await xctAssertEqualAsync(await recorder.count(of: "fetch"), 1)
    }

    func testConcurrentStarterRefreshCallersShareOneNetworkFetch() async throws {
        let recorder = OfflineShellEventRecorder()
        let gate = TestAsyncGate()
        let response = try makeStarterResponseData(revision: "shared")
        let service = StarterSnapshotService(
            cacheStore: MemoryJSONSnapshotStore(),
            revisionProbe: { nil },
            snapshotFetch: {
                await recorder.record("fetch")
                await gate.wait()
                return response
            }
        )

        async let first = service.refresh()
        let fetchStarted = await waitForOfflineShellCondition {
            await recorder.count(of: "fetch") == 1
        }
        XCTAssertTrue(fetchStarted)
        async let second = service.refresh()
        await gate.openGate()

        let firstOutcome = await first
        let secondOutcome = await second
        XCTAssertEqual(firstOutcome, .refreshed)
        XCTAssertEqual(secondOutcome, .refreshed)
        await xctAssertEqualAsync(await recorder.count(of: "fetch"), 1)
    }

}

extension OfflineSnapshotServiceTests {
    func testMoadimCacheRoundTripFiltersUnpublishedAndOrdersCatalogue() async throws {
        let response = try makeMoadimResponseData()
        let encoded = try GraphQLJSON.makeEncoder().encode(response)
        let service = MoadimCatalogService(
            cacheStore: MemoryJSONSnapshotStore(data: encoded),
            catalogueFetch: { throw OfflineShellTestError("network must not run") }
        )

        await xctAssertTrueAsync(await service.loadCached())
        let state = await service.currentState()
        XCTAssertEqual(state.moadim.map(\.slug), ["shavuot", "pesach"])
        let pesach = try XCTUnwrap(state.moadim.last)
        XCTAssertEqual(pesach.articleIDs, [7, 9])
        XCTAssertEqual(pesach.sections.map(\.label), ["ראשון", "שני"])
        XCTAssertEqual(pesach.sections[1].ranges.map(\.id), [91, 92])
    }

    func testFailedMoadimRefreshKeepsLastGoodCatalogue() async throws {
        let response = try makeMoadimResponseData()
        let encoded = try GraphQLJSON.makeEncoder().encode(response)
        let recorder = DiagnosticWriteRecorder()
        let service = MoadimCatalogService(
            cacheStore: MemoryJSONSnapshotStore(data: encoded),
            catalogueFetch: { throw OfflineShellTestError("offline") },
            diagnosticLogger: recorder.logger()
        )
        await xctAssertTrueAsync(await service.loadCached())

        await xctAssertEqualAsync(await service.refresh(), .failed)
        let state = await service.currentState()
        XCTAssertEqual(state.moadim.count, 2)
        XCTAssertEqual(state.revision, 1)
        XCTAssertTrue(recorder.writes().contains { $0.contains("kept-last-good") })
    }

    func testConcurrentMoadimRefreshCallersShareOneCatalogueFetch() async throws {
        let recorder = OfflineShellEventRecorder()
        let gate = TestAsyncGate()
        let response = try makeMoadimResponseData()
        let service = MoadimCatalogService(
            cacheStore: MemoryJSONSnapshotStore(),
            catalogueFetch: {
                await recorder.record("fetch")
                await gate.wait()
                return response
            }
        )

        async let first = service.refresh()
        let fetchStarted = await waitForOfflineShellCondition {
            await recorder.count(of: "fetch") == 1
        }
        XCTAssertTrue(fetchStarted)
        async let second = service.refresh()
        await gate.openGate()

        let firstOutcome = await first
        let secondOutcome = await second
        XCTAssertEqual(firstOutcome, .refreshed)
        XCTAssertEqual(secondOutcome, .refreshed)
        await xctAssertEqualAsync(await recorder.count(of: "fetch"), 1)
    }

}

final class StarterDailyArticleOverrideTests: XCTestCase {
    func testStarterCacheRoundTripPreservesCrossPerekOverrideSelection() async throws {
        var counts = Array(repeating: 0, count: 929)
        counts[344] = 1
        let cacheData = try encodedStarterCache(
            revision: "qa-seed",
            articleCounts: counts,
            articles: [
                StarterArticleFixture(id: 5_001, perekID: 535, priority: 1),
                StarterArticleFixture(id: 5_002, perekID: 345, priority: 1)
            ],
            overrides: [ArticleHebrewDateOverrideFixture(month: 4, day: 14, articleID: 5_001)]
        )
        let service = StarterSnapshotService(
            cacheStore: MemoryJSONSnapshotStore(data: cacheData),
            revisionProbe: { nil },
            snapshotFetch: { throw OfflineShellTestError("offline") }
        )

        await xctAssertTrueAsync(await service.loadCached())
        let state = await service.currentState()
        let snapshot = try XCTUnwrap(state.snapshot)
        XCTAssertEqual(snapshot.articleHebrewDateOverrides.map(\.articleId), [5_001])
        XCTAssertEqual(snapshot.articles.map(\.id), [5_001, 5_002])

        let schedule = makeSchedule(entries: [
            makeScheduleEntry(perekID: 345, cycle: 1, dateNumber: 5_787_0414)
        ])
        XCTAssertEqual(
            StarterArticleCounting.articles(
                snapshot: snapshot,
                perekID: 345,
                activeHebrewDateNumber: 5_787_0414,
                schedule: schedule
            ).map(\.id),
            [5_001]
        )
    }

    func testDailyArticleOverrideDoesNotCarryIntoReviewDate() throws {
        let snapshot = try makeStarterResponseData(
            revision: "r1",
            articles: [
                StarterArticleFixture(id: 5_001, perekID: 535, priority: 1),
                StarterArticleFixture(id: 5_002, perekID: 345, priority: 1)
            ],
            overrides: [ArticleHebrewDateOverrideFixture(month: 4, day: 14, articleID: 5_001)]
        ).starter
        let schedule = makeSchedule(entries: [
            makeScheduleEntry(perekID: 345, cycle: 1, dateNumber: 5_787_0414)
        ])
        let reviewDay = try schedule.resolveDay(5_787_0415)
        XCTAssertEqual(reviewDay.status, .review)
        XCTAssertEqual(reviewDay.perekID, 345)

        XCTAssertEqual(
            StarterArticleCounting.articles(
                snapshot: snapshot,
                perekID: 345,
                activeHebrewDateNumber: 5_787_0415,
                schedule: schedule
            ).map(\.id),
            [5_002]
        )
    }

    func testDailyArticleOverrideReturnsAssignedArticleAcrossPerekBoundary() throws {
        let snapshot = try makeStarterResponseData(
            revision: "r1",
            articles: [
                StarterArticleFixture(id: 7, perekID: 2, priority: 1),
                StarterArticleFixture(id: 8, perekID: 9, priority: 1)
            ],
            overrides: [ArticleHebrewDateOverrideFixture(month: 3, day: 30, articleID: 8)]
        ).starter
        let schedule = makeSchedule(entries: [
            makeScheduleEntry(perekID: 1, cycle: 1, dateNumber: 5_775_0329),
            makeScheduleEntry(perekID: 2, cycle: 1, dateNumber: 5_775_0330)
        ])

        XCTAssertEqual(
            StarterArticleCounting.articles(
                snapshot: snapshot,
                perekID: 2,
                activeHebrewDateNumber: 5_775_0330,
                schedule: schedule
            ).map(\.id),
            [8]
        )
    }

    func testDailyArticleOverrideDoesNotApplyToOtherDatesOrPerakim() throws {
        let snapshot = try makeStarterResponseData(
            revision: "r1",
            articles: [
                StarterArticleFixture(id: 7, perekID: 2, priority: 1),
                StarterArticleFixture(id: 8, perekID: 9, priority: 1)
            ],
            overrides: [ArticleHebrewDateOverrideFixture(month: 3, day: 30, articleID: 8)]
        ).starter
        let schedule = makeSchedule(entries: [
            makeScheduleEntry(perekID: 1, cycle: 1, dateNumber: 5_775_0329),
            makeScheduleEntry(perekID: 2, cycle: 1, dateNumber: 5_775_0330)
        ])

        XCTAssertEqual(
            StarterArticleCounting.articles(
                snapshot: snapshot,
                perekID: 2,
                activeHebrewDateNumber: 5_775_0329,
                schedule: schedule
            ).map(\.id),
            [7]
        )
        XCTAssertEqual(
            StarterArticleCounting.articles(
                snapshot: snapshot,
                perekID: 1,
                activeHebrewDateNumber: 5_775_0330,
                schedule: schedule
            ).map(\.id),
            []
        )
    }
}
