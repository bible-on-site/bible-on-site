import Foundation
import TanahFeatureState
import XCTest

final class ShellNavigationTests: XCTestCase {
    func testNavigationTitlesUseNativeHebrewCopy() {
        XCTAssertEqual(ShellRoute.terms.navigationTitle, "תנאי שימוש ופרטיות")
        XCTAssertEqual(ShellRoute.search.navigationTitle, "חיפוש")
        XCTAssertEqual(ShellRoute.calendarReader(AppLinkTarget(perekID: 1)).navigationTitle, "תנ\"ך על הפרק")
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
        XCTAssertEqual(state.stack, [.calendarReader(target)])
        XCTAssertNil(state.pendingAppLink)
        XCTAssertTrue(state.navigationInFlight)

        await xctAssertTrueAsync(await coordinator.navigationDidSettle())
        state = await coordinator.state()
        XCTAssertEqual(state.stack, [.calendarReader(target)])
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
        let reader = await coordinator.performUser(.push(.calendarReader(AppLinkTarget(perekID: 1))))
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
        let unrelated = await coordinator.performUser(.push(.terms))
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: unrelated.generation))

        let secondTarget = AppLinkTarget(perekID: 154, pasukNumber: 3)
        let second = await coordinator.receiveAppLink(secondTarget)
        XCTAssertEqual(second.action, .performed)
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: second.generation))
        let state = await coordinator.state()
        XCTAssertEqual(state.stack, [.calendarReader(secondTarget), .terms])
    }

    func testAppLinkDoesNotRetargetForeignDivisionReaders() async {
        let coordinator = ShellNavigationCoordinator()
        let rootGeneration = await coordinator.completeStartup()
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: rootGeneration))
        let foreignTarget = AppLinkTarget(perekID: 20)
        let push = await coordinator.performUser(.push(.parashaReader(foreignTarget)))
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: push.generation))

        let linkTarget = AppLinkTarget(perekID: 154)
        let admission = await coordinator.receiveAppLink(linkTarget)
        XCTAssertEqual(admission.action, .performed)
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: admission.generation))
        let state = await coordinator.state()
        XCTAssertEqual(state.stack, [.parashaReader(foreignTarget), .calendarReader(linkTarget)])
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
        XCTAssertEqual(state.stack, [.calendarReader(target)])
    }

    func testSystemBackMutationDoesNotArmASecondTransition() async {
        let coordinator = ShellNavigationCoordinator()
        let rootGeneration = await coordinator.completeStartup()
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: rootGeneration))
        let push = await coordinator.performUser(.push(.search))
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: push.generation))

        await coordinator.systemPopAlreadyPresented()
        let state = await coordinator.state()
        XCTAssertEqual(state.stack, [])
        XCTAssertFalse(state.navigationInFlight)
    }

    func testRestorationBeforeStartupIsReplacedWithoutTransition() async {
        let coordinator = ShellNavigationCoordinator()
        let target = AppLinkTarget(perekID: 8)
        await coordinator.restore(
            stack: [.calendar, .calendarReader(target)],
            pendingAppLink: target
        )
        var state = await coordinator.state()
        XCTAssertEqual(state.stack, [.calendar, .calendarReader(target)])
        XCTAssertFalse(state.navigationInFlight)

        let rootGeneration = await coordinator.completeStartup()
        state = await coordinator.state()
        XCTAssertTrue(state.navigationInFlight)
        XCTAssertEqual(state.currentGeneration, rootGeneration)
        XCTAssertEqual(state.pendingAppLink, target)
    }
}
