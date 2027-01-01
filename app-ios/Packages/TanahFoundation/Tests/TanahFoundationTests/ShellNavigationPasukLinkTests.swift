import Foundation
import TanahFeatureState
import XCTest

final class ShellNavigationPasukLinkTests: XCTestCase {
    func testRepeatedIdenticalPasukLinkIssuesFreshCommandsWithoutTransition() async {
        let coordinator = ShellNavigationCoordinator()
        let rootGeneration = await coordinator.completeStartup()
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: rootGeneration))
        let target = AppLinkTarget(perekID: 1, pasukNumber: 19)
        let first = await coordinator.receiveAppLink(target)
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: first.generation))
        var state = await coordinator.state()
        XCTAssertEqual(state.pasukLinkCommand?.sequence, 1)

        for expectedSequence in 2...3 {
            let repeated = await coordinator.receiveAppLink(target)
            XCTAssertEqual(repeated, ShellNavigationAdmission(action: .completedWithoutTransition, generation: nil))
            state = await coordinator.state()
            XCTAssertEqual(state.pasukLinkCommand?.sequence, expectedSequence)
            XCTAssertEqual(state.pasukLinkCommand?.pasukNumber, 19)
            XCTAssertEqual(state.stack, [.calendarReader(.calendar(perekID: 1, pasukNumber: 19))])
            XCTAssertFalse(state.navigationInFlight)
        }
    }

    func testPasukOnlyChangeOnTheSamePerekRetargetsWithoutShellTransition() async {
        let coordinator = ShellNavigationCoordinator()
        let rootGeneration = await coordinator.completeStartup()
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: rootGeneration))
        let existingTarget = ReaderTarget(unitID: 1, pasukNumber: 12, studyDateNumber: 7)
        let push = await coordinator.performUser(.push(.calendarReader(existingTarget)))
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: push.generation))

        let retarget = await coordinator.receiveAppLink(AppLinkTarget(perekID: 1, pasukNumber: 19))

        XCTAssertEqual(retarget, ShellNavigationAdmission(action: .completedWithoutTransition, generation: nil))
        let state = await coordinator.state()
        XCTAssertEqual(
            state.stack,
            [.calendarReader(ReaderTarget(unitID: 1, pasukNumber: 19, studyDateNumber: 7))]
        )
        XCTAssertEqual(state.pasukLinkCommand?.sequence, 1)
        XCTAssertEqual(state.pasukLinkCommand?.pasukNumber, 19)
        XCTAssertFalse(state.navigationInFlight)
    }

    func testPasukFreeLinkToTheSamePerekPreservesTheCanonicalPasukAnchor() async throws {
        let coordinator = ShellNavigationCoordinator()
        let rootGeneration = await coordinator.completeStartup()
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: rootGeneration))
        let anchored = await coordinator.receiveAppLink(AppLinkTarget(perekID: 1, pasukNumber: 19))
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: anchored.generation))
        let anchoredState = await coordinator.state()
        let deliveredSequence = try XCTUnwrap(anchoredState.pasukLinkCommand?.sequence)
        await xctAssertTrueAsync(await coordinator.completePasukLinkCommand(sequence: deliveredSequence))

        let pasukFree = await coordinator.receiveAppLink(AppLinkTarget(perekID: 1))

        XCTAssertEqual(pasukFree, ShellNavigationAdmission(action: .completedWithoutTransition, generation: nil))
        let state = await coordinator.state()
        XCTAssertEqual(state.stack, [.calendarReader(.calendar(perekID: 1, pasukNumber: 19))])
        XCTAssertNil(state.pasukLinkCommand)
        XCTAssertFalse(state.navigationInFlight)
    }

    func testPasukLinkCommandSequencesRemainMonotonicallyFresh() async throws {
        let coordinator = ShellNavigationCoordinator()
        let rootGeneration = await coordinator.completeStartup()
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: rootGeneration))
        var previousSequence = 0

        for pasukNumber in [12, 19, 19, 20] {
            let admission = await coordinator.receiveAppLink(AppLinkTarget(perekID: 1, pasukNumber: pasukNumber))
            if admission.action == .performed {
                await xctAssertTrueAsync(
                    await coordinator.navigationDidSettle(expectedGeneration: admission.generation)
                )
            }
            let state = await coordinator.state()
            let sequence = try XCTUnwrap(state.pasukLinkCommand?.sequence)
            XCTAssertGreaterThan(sequence, previousSequence)
            previousSequence = sequence
        }
    }

    func testStalePasukCommandCompletionCannotConsumeAFreshCommand() async throws {
        let coordinator = ShellNavigationCoordinator()
        let rootGeneration = await coordinator.completeStartup()
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: rootGeneration))
        let target = AppLinkTarget(perekID: 1, pasukNumber: 19)
        let first = await coordinator.receiveAppLink(target)
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: first.generation))
        var state = await coordinator.state()
        let firstSequence = try XCTUnwrap(state.pasukLinkCommand?.sequence)

        await xctAssertFalseAsync(await coordinator.completePasukLinkCommand(sequence: firstSequence + 1))
        await xctAssertTrueAsync(await coordinator.completePasukLinkCommand(sequence: firstSequence))
        state = await coordinator.state()
        XCTAssertNil(state.pasukLinkCommand)

        _ = await coordinator.receiveAppLink(target)
        state = await coordinator.state()
        let freshSequence = try XCTUnwrap(state.pasukLinkCommand?.sequence)
        XCTAssertGreaterThan(freshSequence, firstSequence)
        await xctAssertFalseAsync(await coordinator.completePasukLinkCommand(sequence: firstSequence))
        state = await coordinator.state()
        XCTAssertEqual(state.pasukLinkCommand?.sequence, freshSequence)
    }
}
