import Foundation
import TanahFeatureState
import XCTest

final class ShellNavigationTests: XCTestCase {
    func testNavigationTitlesUseNativeHebrewCopy() {
        XCTAssertEqual(ShellRoute.terms.navigationTitle, "תנאי שימוש ופרטיות")
        XCTAssertEqual(ShellRoute.search.navigationTitle, "חיפוש")
        XCTAssertEqual(ShellRoute.calendarReader(.calendar(perekID: 1)).navigationTitle, "תנ\"ך על הפרק")
    }

    func testUserInputBeforeStartupIsAbsorbed() async {
        let coordinator = ShellNavigationCoordinator()
        let admission = await coordinator.performUser(.push(.search))
        XCTAssertEqual(admission, ShellNavigationAdmission(action: .absorbed, generation: nil))
        let state = await coordinator.state()
        XCTAssertEqual(state.stack, [])
        XCTAssertFalse(state.navigationInFlight)
    }

    func testStartupCompletionArmsRootReplacementAndDeferredDeepLinkFollowsIt() async {
        let coordinator = ShellNavigationCoordinator()
        let target = AppLinkTarget(perekID: 154, pasukNumber: 3)
        let deferred = await coordinator.receiveAppLink(target)
        XCTAssertEqual(deferred.action, .deferredUntilStartup)

        let rootGeneration = await coordinator.completeStartup()
        var state = await coordinator.state()
        XCTAssertEqual(state.currentGeneration, rootGeneration)
        XCTAssertEqual(state.pendingAppLink, target)
        XCTAssertTrue(state.navigationInFlight)

        let settled = await coordinator.navigationDidSettle(expectedGeneration: rootGeneration)
        XCTAssertTrue(settled)
        state = await coordinator.state()
        XCTAssertEqual(state.stack, [.calendarReader(ReaderTarget(appLinkTarget: target))])
        XCTAssertNil(state.pendingAppLink)
        XCTAssertTrue(state.navigationInFlight)

        await xctAssertTrueAsync(await coordinator.navigationDidSettle())
        state = await coordinator.state()
        XCTAssertEqual(state.stack, [.calendarReader(ReaderTarget(appLinkTarget: target))])
        XCTAssertFalse(state.navigationInFlight)
    }

    func testRapidUserInputIsAbsorbedWhileDependentNavigationQueues() async {
        let coordinator = ShellNavigationCoordinator()
        let rootGeneration = await coordinator.completeStartup()
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: rootGeneration))

        let first = await coordinator.performUser(.push(.search))
        XCTAssertEqual(first.action, .performed)
        let absorbed = await coordinator.performUser(.push(.terms))
        XCTAssertEqual(absorbed.action, .absorbed)
        let dependent = await coordinator.performDependent(.push(.authors))
        XCTAssertEqual(dependent.action, .queued)

        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: first.generation))
        var state = await coordinator.state()
        XCTAssertEqual(state.stack, [.search, .authors])
        XCTAssertTrue(state.navigationInFlight)

        await xctAssertTrueAsync(await coordinator.navigationDidSettle())
        state = await coordinator.state()
        XCTAssertEqual(state.stack, [.search, .authors])
        XCTAssertFalse(state.navigationInFlight)
    }

    func testNoOpPopAtRootDoesNotArmSettleGate() async {
        let coordinator = ShellNavigationCoordinator()
        let rootGeneration = await coordinator.completeStartup()
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: rootGeneration))

        let admission = await coordinator.performUser(.pop)
        XCTAssertEqual(admission, ShellNavigationAdmission(action: .completedWithoutTransition, generation: nil))
        let state = await coordinator.state()
        XCTAssertFalse(state.navigationInFlight)
        XCTAssertNil(state.currentGeneration)
    }

    func testPopToRootClearsTheWholeHomeStack() async {
        let coordinator = ShellNavigationCoordinator()
        let rootGeneration = await coordinator.completeStartup()
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: rootGeneration))
        let first = await coordinator.performUser(.push(.search))
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: first.generation))
        let second = await coordinator.performUser(.push(.terms))
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: second.generation))

        let home = await coordinator.performUser(.popToRoot)
        XCTAssertEqual(home.action, .performed)
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: home.generation))
        let state = await coordinator.state()
        XCTAssertEqual(state.stack, [])
    }

    func testReplaceWithRootSwitchesSectionsWithoutGrowingTheStack() async {
        let coordinator = ShellNavigationCoordinator()
        let rootGeneration = await coordinator.completeStartup()
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: rootGeneration))
        let search = await coordinator.performUser(.push(.search))
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: search.generation))
        let reader = await coordinator.performUser(.push(.calendarReader(.calendar(perekID: 1))))
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: reader.generation))

        let calendar = await coordinator.performUser(.replaceWithRoot(.calendar))
        XCTAssertEqual(calendar.action, .performed)
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: calendar.generation))
        var state = await coordinator.state()
        XCTAssertEqual(state.stack, [.calendar])

        let tanahpedia = await coordinator.performUser(.replaceWithRoot(.tanahpedia))
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: tanahpedia.generation))
        state = await coordinator.state()
        XCTAssertEqual(state.stack, [.tanahpedia])
    }

    func testReplaceWithCurrentRootIsACompletedNoOp() async {
        let coordinator = ShellNavigationCoordinator()
        let rootGeneration = await coordinator.completeStartup()
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: rootGeneration))
        let search = await coordinator.performUser(.replaceWithRoot(.search))
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: search.generation))

        let duplicate = await coordinator.performUser(.replaceWithRoot(.search))
        XCTAssertEqual(duplicate.action, .completedWithoutTransition)
        let state = await coordinator.state()
        XCTAssertEqual(state.stack, [.search])
        XCTAssertFalse(state.navigationInFlight)
    }

    func testAppLinkPushesCalendarReaderAndRetargetsThatReaderInPlace() async {
        let coordinator = ShellNavigationCoordinator()
        let rootGeneration = await coordinator.completeStartup()
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: rootGeneration))

        let firstTarget = AppLinkTarget(perekID: 1)
        let first = await coordinator.receiveAppLink(firstTarget)
        XCTAssertEqual(first.action, .performed)
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: first.generation))
        let secondTarget = AppLinkTarget(perekID: 154, pasukNumber: 3)
        let second = await coordinator.receiveAppLink(secondTarget)
        XCTAssertEqual(second.action, .performed)
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: second.generation))
        let state = await coordinator.state()
        XCTAssertEqual(state.stack, [.calendarReader(ReaderTarget(appLinkTarget: secondTarget))])
    }

}

extension ShellNavigationTests {
    func testPerekLinkFromArticleOrAuthorPushesAboveItAndBackPreservesOriginalReader() async {
        let original = ShellRoute.calendarReader(.calendar(perekID: 1))
        let article = ShellRoute.articleDetail(articleID: 7, perekID: 1, searchPhrase: nil)
        let coordinator = ShellNavigationCoordinator()
        let rootGeneration = await coordinator.completeStartup()
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: rootGeneration))
        let readerPush = await coordinator.performUser(.push(original))
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: readerPush.generation))
        let articlePush = await coordinator.performUser(.push(article))
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: articlePush.generation))

        for openAuthor in [false, true] {
            if openAuthor {
                let author = await coordinator.performUser(.push(.authorDetail(authorID: 1, authorName: "Author")))
                await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: author.generation))
            }
            let prior = await coordinator.state()
            let target = AppLinkTarget(perekID: 154, pasukNumber: 3)
            let link = await coordinator.receiveAppLink(target)
            await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: link.generation))
            let linked = await coordinator.state()
            XCTAssertEqual(linked.stack, prior.stack + [.calendarReader(ReaderTarget(appLinkTarget: target))])

            let back = await coordinator.performUser(.pop)
            await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: back.generation))
            let returned = await coordinator.state()
            XCTAssertEqual(returned.stack, prior.stack)
        }
    }

    func testAppLinkDoesNotRetargetForeignDivisionReaders() async {
        let coordinator = ShellNavigationCoordinator()
        let rootGeneration = await coordinator.completeStartup()
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: rootGeneration))
        let foreignTarget = ReaderTarget(unitID: 20)
        let push = await coordinator.performUser(.push(.parashaReader(foreignTarget)))
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: push.generation))

        let linkTarget = AppLinkTarget(perekID: 154)
        let admission = await coordinator.receiveAppLink(linkTarget)
        XCTAssertEqual(admission.action, .performed)
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: admission.generation))
        let state = await coordinator.state()
        XCTAssertEqual(
            state.stack,
            [.parashaReader(foreignTarget), .calendarReader(ReaderTarget(appLinkTarget: linkTarget))]
        )
    }

    func testIdenticalAppLinkIsACompletedNoOp() async {
        let coordinator = ShellNavigationCoordinator()
        let rootGeneration = await coordinator.completeStartup()
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: rootGeneration))
        let target = AppLinkTarget(perekID: 154, articleID: 456)
        let first = await coordinator.receiveAppLink(target)
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: first.generation))

        let duplicate = await coordinator.receiveAppLink(target)
        XCTAssertEqual(duplicate.action, .completedWithoutTransition)
        let state = await coordinator.state()
        XCTAssertFalse(state.navigationInFlight)
        XCTAssertEqual(
            state.stack,
            [.calendarReader(.calendar(perekID: 154)), .articleDetail(articleID: 456, perekID: 154, searchPhrase: nil)]
        )
    }

    func testRestorationBeforeStartupIsReplacedWithoutTransition() async {
        let coordinator = ShellNavigationCoordinator()
        let target = AppLinkTarget(perekID: 8)
        await coordinator.restore(
            stack: [.calendar, .calendarReader(ReaderTarget(appLinkTarget: target))],
            pendingAppLink: target
        )
        var state = await coordinator.state()
        XCTAssertEqual(state.stack, [.calendar, .calendarReader(ReaderTarget(appLinkTarget: target))])
        XCTAssertFalse(state.navigationInFlight)

        let rootGeneration = await coordinator.completeStartup()
        state = await coordinator.state()
        XCTAssertTrue(state.navigationInFlight)
        XCTAssertEqual(state.currentGeneration, rootGeneration)
        XCTAssertEqual(state.pendingAppLink, target)
    }

    func testInReaderTurnUpdatesCanonicalTargetWithoutArmingShellTransition() async {
        let coordinator = ShellNavigationCoordinator()
        let rootGeneration = await coordinator.completeStartup()
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: rootGeneration))
        let firstTarget = ReaderTarget.calendar(perekID: 1, pasukNumber: 5)
        let push = await coordinator.performUser(.push(.calendarReader(firstTarget)))
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: push.generation))

        await xctAssertFalseAsync(await coordinator.updateCurrentReaderTarget(.calendar(perekID: 1)))
        let secondTarget = ReaderTarget.calendar(perekID: 2)
        let changed = await coordinator.updateCurrentReaderTarget(secondTarget)

        XCTAssertTrue(changed)
        let state = await coordinator.state()
        XCTAssertEqual(state.stack, [.calendarReader(secondTarget)])
        XCTAssertFalse(state.navigationInFlight)
        XCTAssertNil(state.currentGeneration)
    }

    func testInReaderTurnPreservesDivisionReaderKind() async {
        let coordinator = ShellNavigationCoordinator()
        let rootGeneration = await coordinator.completeStartup()
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: rootGeneration))
        let push = await coordinator.performUser(.push(.parashaReader(ReaderTarget(unitID: 1))))
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: push.generation))

        let changed = await coordinator.updateCurrentReaderTarget(ReaderTarget(unitID: 2))

        XCTAssertTrue(changed)
        let state = await coordinator.state()
        XCTAssertEqual(state.stack, [.parashaReader(ReaderTarget(unitID: 2))])
    }

    func testInReaderTurnDoesNotMutateDuringShellTransition() async {
        let coordinator = ShellNavigationCoordinator()
        let rootGeneration = await coordinator.completeStartup()
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: rootGeneration))
        let firstTarget = ReaderTarget.calendar(perekID: 1)
        let push = await coordinator.performUser(.push(.calendarReader(firstTarget)))

        let changed = await coordinator.updateCurrentReaderTarget(.calendar(perekID: 2))

        XCTAssertFalse(changed)
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: push.generation))
        let state = await coordinator.state()
        XCTAssertEqual(state.stack, [.calendarReader(firstTarget)])
    }
}

final class ShellSystemBackNavigationTests: XCTestCase {
    func testSystemBackBlocksInterleavingAndThenRunsQueuedNavigation() async {
        let coordinator = ShellNavigationCoordinator()
        let rootGeneration = await coordinator.completeStartup()
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: rootGeneration))
        let push = await coordinator.performUser(.push(.search))
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: push.generation))

        let platformGeneration = await coordinator.systemPopDidBegin(poppedRoute: .search)
        XCTAssertNotNil(platformGeneration)
        var state = await coordinator.state()
        XCTAssertTrue(state.navigationInFlight)

        let interleavedUserInput = await coordinator.performUser(.push(.terms))
        XCTAssertEqual(interleavedUserInput.action, .absorbed)
        let dependentNavigation = await coordinator.performDependent(.push(.authors))
        XCTAssertEqual(dependentNavigation.action, .queued)

        let presented = await coordinator.systemPopAlreadyPresented()
        XCTAssertTrue(presented)
        state = await coordinator.state()
        XCTAssertEqual(state.stack, [.authors])
        XCTAssertTrue(state.navigationInFlight)

        await xctAssertTrueAsync(await coordinator.navigationDidSettle())
        state = await coordinator.state()
        XCTAssertEqual(state.stack, [.authors])
        XCTAssertFalse(state.navigationInFlight)
    }

    func testCancelledSystemBackPreservesTheCapturedRoute() async {
        let coordinator = ShellNavigationCoordinator()
        let rootGeneration = await coordinator.completeStartup()
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: rootGeneration))
        let push = await coordinator.performUser(.push(.search))
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: push.generation))

        let platformGeneration = await coordinator.systemPopDidBegin(poppedRoute: .search)
        XCTAssertNotNil(platformGeneration)
        let cancelled = await coordinator.systemPopCancelled()
        XCTAssertTrue(cancelled)

        let state = await coordinator.state()
        XCTAssertEqual(state.stack, [.search])
        XCTAssertFalse(state.navigationInFlight)
    }

    func testCancelledSystemBackDrainsQueuedDependentNavigation() async {
        let coordinator = ShellNavigationCoordinator()
        let rootGeneration = await coordinator.completeStartup()
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: rootGeneration))
        let push = await coordinator.performUser(.push(.search))
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: push.generation))

        let platformGeneration = await coordinator.systemPopDidBegin(poppedRoute: .search)
        XCTAssertNotNil(platformGeneration)
        let dependentNavigation = await coordinator.performDependent(.push(.authors))
        XCTAssertEqual(dependentNavigation.action, .queued)

        let cancelled = await coordinator.systemPopCancelled()
        XCTAssertTrue(cancelled)
        var state = await coordinator.state()
        XCTAssertEqual(state.stack, [.search, .authors])
        XCTAssertTrue(state.navigationInFlight)

        await xctAssertTrueAsync(await coordinator.navigationDidSettle())
        state = await coordinator.state()
        XCTAssertEqual(state.stack, [.search, .authors])
        XCTAssertFalse(state.navigationInFlight)
    }

    func testConcurrentSystemBackRemovesOnlyTheCapturedRoute() async {
        let coordinator = ShellNavigationCoordinator()
        let rootGeneration = await coordinator.completeStartup()
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: rootGeneration))
        let push = await coordinator.performUser(.push(.search))
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: push.generation))

        let termsPush = await coordinator.performUser(.push(.terms))
        XCTAssertEqual(termsPush.action, .performed)
        let platformGeneration = await coordinator.systemPopDidBegin(poppedRoute: .search)
        XCTAssertNil(platformGeneration)

        let presented = await coordinator.systemPopAlreadyPresented()
        XCTAssertFalse(presented)
        var state = await coordinator.state()
        XCTAssertEqual(state.stack, [.terms])
        XCTAssertTrue(state.navigationInFlight)

        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: termsPush.generation))
        state = await coordinator.state()
        XCTAssertEqual(state.stack, [.terms])
        XCTAssertFalse(state.navigationInFlight)
    }

    func testUntrackedSystemBackCompletionIsIgnored() async {
        let coordinator = ShellNavigationCoordinator()
        let rootGeneration = await coordinator.completeStartup()
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: rootGeneration))
        let push = await coordinator.performUser(.push(.search))
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: push.generation))

        let presented = await coordinator.systemPopAlreadyPresented()
        XCTAssertFalse(presented)
        let state = await coordinator.state()
        XCTAssertEqual(state.stack, [.search])
        XCTAssertFalse(state.navigationInFlight)
    }
}
