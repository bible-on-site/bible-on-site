import Foundation
import TanahFeatureState
import XCTest

final class ExternalLinkRestorationTests: XCTestCase {
    func testSuccessiveArticleLinksReplaceTheTrailingPairAndRestoreTheLatestArticle() async {
        let coordinator = ShellNavigationCoordinator()
        let history: [ShellRoute] = [.search]
        await coordinator.restore(stack: history, pendingAppLink: nil)
        let startup = await coordinator.completeStartup()
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: startup))

        for perekID in 1...6 {
            let target = AppLinkTarget(perekID: perekID, articleID: 100 + perekID)
            let admission = await coordinator.receiveAppLink(target)
            XCTAssertEqual(admission.action, .performed)
            await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: admission.generation))
        }

        let state = await coordinator.state()
        let expected = RestorableNavigationState(
            schema: RouteRestorationPolicy.schema,
            stack: history + [
                .calendarReader(.calendar(perekID: 6)),
                .articleDetail(articleID: 106, perekID: 6, searchPhrase: nil)
            ],
            pendingAppLink: nil
        )
        XCTAssertEqual(state.stack, expected.stack)
        XCTAssertTrue(
            RouteRestorationPolicy.isValid(
                RestorableNavigationState(
                    schema: expected.schema, stack: state.stack, pendingAppLink: state.pendingAppLink)
            ))
        let controller = RouteRestorationController(store: MemoryRouteSnapshotStore())
        await controller.save(state: state)
        let restored = await controller.restore()
        XCTAssertEqual(restored, expected)
    }

    func testWarmArticleLinkKeepsTheSamePereksAnchoredReader() async {
        let coordinator = ShellNavigationCoordinator()
        let generation = await coordinator.completeStartup()
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: generation))

        let scripture = await coordinator.receiveAppLink(AppLinkTarget(perekID: 1, pasukNumber: 19))
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: scripture.generation))
        _ = await coordinator.receiveAppLink(AppLinkTarget(perekID: 1, articleID: 7))

        let state = await coordinator.state()
        XCTAssertEqual(
            state.stack,
            [
                .calendarReader(.calendar(perekID: 1, pasukNumber: 19)),
                .articleDetail(articleID: 7, perekID: 1, searchPhrase: nil)
            ]
        )
    }

    func testColdArticleLinkOverridesRestorationRegardlessOfArrivalOrder() async {
        let restoredStack: [ShellRoute] = [.search]
        let restoredLink = AppLinkTarget(perekID: 1, pasukNumber: 4)
        let externalLink = AppLinkTarget(perekID: 154, articleID: 456)
        for restoreFirst in [false, true] {
            let coordinator = ShellNavigationCoordinator()
            if restoreFirst {
                await coordinator.restore(stack: restoredStack, pendingAppLink: restoredLink)
            }
            _ = await coordinator.receiveAppLink(externalLink)
            if !restoreFirst {
                await coordinator.restore(stack: restoredStack, pendingAppLink: restoredLink)
            }
            let generation = await coordinator.completeStartup()
            await coordinator.navigationDidSettle(expectedGeneration: generation)
            let state = await coordinator.state()
            XCTAssertEqual(
                state.stack,
                [
                    .calendarReader(.calendar(perekID: 154)),
                    .articleDetail(articleID: 456, perekID: 154, searchPhrase: nil)
                ]
            )
            XCTAssertNil(state.pendingAppLink)
        }
    }
}

final class RouteRestorationTests: XCTestCase {
    func testRestoresAnArticleWithItsAnchoredReaderUnderneath() async {
        let controller = RouteRestorationController(store: MemoryRouteSnapshotStore())
        let stack: [ShellRoute] = [
            .calendarReader(.calendar(perekID: 154, pasukNumber: 3)),
            .articleDetail(articleID: 456, perekID: 154, searchPhrase: nil)
        ]
        await controller.save(state: makeShellState(stack: stack))
        let restored = await controller.restore()
        XCTAssertEqual(restored?.stack, stack)
        XCTAssertNil(restored?.pendingAppLink)
    }

    func testDetailRoutesRoundTripAndRejectInvalidIdentifiers() throws {
        let state = RestorableNavigationState(
            schema: RouteRestorationPolicy.schema,
            stack: [
                .authors,
                .authorDetail(authorID: 2, authorName: "הרב"),
                .articleDetail(articleID: 3, perekID: 1, searchPhrase: "בראשית"),
                .articleDetail(articleID: 4, perekID: nil, searchPhrase: nil),
                .authorDetail(authorID: 5, authorName: nil)
            ],
            pendingAppLink: nil
        )
        XCTAssertTrue(RouteRestorationPolicy.isValid(state))
        XCTAssertEqual(
            try JSONDecoder().decode(RestorableNavigationState.self, from: JSONEncoder().encode(state)),
            state
        )
        for route: ShellRoute in [
            .authorDetail(authorID: 0, authorName: nil),
            .articleDetail(articleID: -1, perekID: nil, searchPhrase: nil),
            .articleDetail(articleID: 3, perekID: 930, searchPhrase: nil)
        ] {
            XCTAssertFalse(
                RouteRestorationPolicy.isValid(
                    RestorableNavigationState(schema: state.schema, stack: [route], pendingAppLink: nil)
                )
            )
        }
    }

    func testPolicyAcceptsBoundedValidReaderAndPlaceholderRoutes() {
        let state = RestorableNavigationState(
            schema: RouteRestorationPolicy.schema,
            stack: [
                .calendar,
                .calendarReader(.calendar(perekID: 154, pasukNumber: 3)),
                .terms
            ],
            pendingAppLink: AppLinkTarget(perekID: 1)
        )
        XCTAssertTrue(RouteRestorationPolicy.isValid(state))
    }

    func testPolicyRejectsInvalidSchemaDepthTargetsAndReaderFanout() {
        let validTarget = ReaderTarget.calendar(perekID: 1)
        XCTAssertFalse(
            RouteRestorationPolicy.isValid(
                RestorableNavigationState(schema: 99, stack: [], pendingAppLink: nil)
            )
        )
        XCTAssertFalse(
            RouteRestorationPolicy.isValid(
                RestorableNavigationState(
                    schema: 1,
                    stack: Array(repeating: .terms, count: RouteRestorationPolicy.maximumDepth + 1),
                    pendingAppLink: nil
                )
            )
        )
        XCTAssertFalse(
            RouteRestorationPolicy.isValid(
                RestorableNavigationState(
                    schema: 1,
                    stack: [.calendarReader(.calendar(perekID: 930))],
                    pendingAppLink: nil
                )
            )
        )
        XCTAssertFalse(
            RouteRestorationPolicy.isValid(
                RestorableNavigationState(
                    schema: 1,
                    stack: [.calendarReader(.calendar(perekID: 1, articleID: 2, pasukNumber: 3))],
                    pendingAppLink: nil
                )
            )
        )
        XCTAssertFalse(
            RouteRestorationPolicy.isValid(
                RestorableNavigationState(
                    schema: 1,
                    stack: Array(
                        repeating: .calendarReader(validTarget),
                        count: RouteRestorationPolicy.maximumReaderInstances + 1
                    ),
                    pendingAppLink: nil
                )
            )
        )
    }

    func testSaveAndRestoreRoundTripTheExactRouteState() async {
        let store = MemoryRouteSnapshotStore()
        let controller = RouteRestorationController(store: store)
        let readerTarget = ReaderTarget.calendar(perekID: 154, pasukNumber: 3)
        let pendingTarget = AppLinkTarget(perekID: 154, pasukNumber: 3)
        let state = makeShellState(
            stack: [.calendar, .calendarReader(readerTarget)],
            pendingAppLink: pendingTarget
        )

        await controller.save(state: state)
        let restored = await controller.restore()

        XCTAssertEqual(
            restored,
            RestorableNavigationState(
                schema: RouteRestorationPolicy.schema,
                stack: [.calendar, .calendarReader(readerTarget)],
                pendingAppLink: pendingTarget
            )
        )
        await xctAssertEqualAsync(await store.writeCount, 1)
    }

    func testPreStartupStateIsNotPersisted() async {
        let store = MemoryRouteSnapshotStore()
        let controller = RouteRestorationController(store: store)
        await controller.save(
            state: makeShellState(stack: [.search], startupComplete: false)
        )
        await xctAssertEqualAsync(await store.writeCount, 0)
        let restored = await controller.restore()
        XCTAssertNil(restored)
    }

    func testCorruptSnapshotIsDiscardedAtomicallyRatherThanPartiallyApplied() async {
        let store = MemoryRouteSnapshotStore(data: Data("not json".utf8))
        let recorder = DiagnosticWriteRecorder()
        let controller = RouteRestorationController(store: store, diagnosticLogger: recorder.logger())

        let restored = await controller.restore()

        XCTAssertNil(restored)
        await xctAssertEqualAsync(await store.removeCount, 1)
        let storedData = await store.data
        XCTAssertNil(storedData)
        XCTAssertTrue(recorder.writes().contains { $0.contains("route-restoration") })
    }

    func testSemanticallyInvalidSnapshotIsDiscarded() async throws {
        let invalid = RestorableNavigationState(
            schema: RouteRestorationPolicy.schema,
            stack: [.calendarReader(.calendar(perekID: 0))],
            pendingAppLink: nil
        )
        let data = try JSONEncoder().encode(invalid)
        let store = MemoryRouteSnapshotStore(data: data)
        let controller = RouteRestorationController(store: store)

        let restored = await controller.restore()
        XCTAssertNil(restored)
        await xctAssertEqualAsync(await store.removeCount, 1)
    }

}

extension RouteRestorationTests {
    func testPolicyValidatesDivisionUnitBoundsAndRejectsDivisionAnchors() {
        XCTAssertTrue(
            RouteRestorationPolicy.isValid(
                RestorableNavigationState(
                    schema: RouteRestorationPolicy.schema,
                    stack: [.parashaReader(ReaderTarget(unitID: 54))],
                    pendingAppLink: nil
                )
            )
        )
        XCTAssertTrue(
            RouteRestorationPolicy.isValid(
                RestorableNavigationState(
                    schema: RouteRestorationPolicy.schema,
                    stack: [.masoraReader(ReaderTarget(unitID: 3_197))],
                    pendingAppLink: nil
                )
            )
        )
        XCTAssertFalse(
            RouteRestorationPolicy.isValid(
                RestorableNavigationState(
                    schema: RouteRestorationPolicy.schema,
                    stack: [.parashaReader(ReaderTarget(unitID: 55))],
                    pendingAppLink: nil
                )
            )
        )
        XCTAssertFalse(
            RouteRestorationPolicy.isValid(
                RestorableNavigationState(
                    schema: RouteRestorationPolicy.schema,
                    stack: [.parashaReader(ReaderTarget(unitID: 1, pasukNumber: 2))],
                    pendingAppLink: nil
                )
            )
        )
        XCTAssertTrue(
            RouteRestorationPolicy.isValid(
                RestorableNavigationState(
                    schema: RouteRestorationPolicy.schema,
                    stack: [.moedReader(ReaderTarget(unitID: 5_000))],
                    pendingAppLink: nil
                )
            )
        )
    }

    func testLegacyPerekTargetPayloadDecodesAsAUnitTarget() throws {
        let payload = Data(
            #"{"schema":1,"stack":[{"calendarReader":{"_0":{"perekID":154,"pasukNumber":3}}}]}"#.utf8
        )

        let state = try JSONDecoder().decode(RestorableNavigationState.self, from: payload)

        XCTAssertEqual(
            state.stack,
            [.calendarReader(.calendar(perekID: 154, pasukNumber: 3))]
        )
        XCTAssertTrue(RouteRestorationPolicy.isValid(state))
    }

    func testFileSnapshotStoreRoundTripsAndRemovesThroughTheFileBoundary() async throws {
        let directory = try TemporaryDirectory()
        let fileURL = directory.url.appendingPathComponent("route-state.json", isDirectory: false)
        let store = FileRouteSnapshotStore(fileURL: fileURL)
        let payload = Data("{\"schema\":1}".utf8)

        try await store.write(payload)
        let writtenPayload = try await store.read()
        XCTAssertEqual(writtenPayload, payload)
        let directoryContents = try FileManager.default.contentsOfDirectory(atPath: directory.url.path)
        XCTAssertFalse(directoryContents.contains { $0.hasSuffix(".tmp") })
        try await store.remove()
        let removedPayload = try await store.read()
        XCTAssertNil(removedPayload)
    }
}
