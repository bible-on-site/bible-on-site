import CoreGraphics
import Foundation
import SwiftUI
import TanahFeatureState
import XCTest

@testable import TanahFlipBook

private final class FlipBookRenderRecorder {
    private(set) var entries: [String] = []

    func text(version: Int, pageID: Int, pane: FlipBookPane) -> Text {
        entries.append("\(version)-\(pageID)-\(pane.rawValue)")
        return Text("render \(version)")
    }

    func removeAll() {
        entries.removeAll()
    }
}

final class FlipBookTests: XCTestCase {
    func testHebrewConfigurationUsesRightSpineForSinglePageAndCenteredSpread() {
        let single = FlipBookConfiguration.hebrew(usesSpread: false)
        let spread = FlipBookConfiguration.hebrew(usesSpread: true)

        XCTAssertEqual(single.transitionStyle, .pageCurl)
        XCTAssertEqual(single.layoutDirection, .rightToLeft)
        XCTAssertEqual(single.spineLocation, .maximum)
        XCTAssertTrue(single.doubleSided)
        XCTAssertEqual(spread.spineLocation, .midpoint)
        XCTAssertTrue(spread.usesSpread)
    }

    func testScrollDataSourceDirectionFlipsOnlyForRightToLeftScroll() {
        XCTAssertEqual(
            FlipBookNavigationPolicy.uiKitDataSourceLogicalDelta(
                edge: .before,
                transitionStyle: .scroll,
                layoutDirection: .rightToLeft
            ),
            1
        )
        XCTAssertEqual(
            FlipBookNavigationPolicy.uiKitDataSourceLogicalDelta(
                edge: .after,
                transitionStyle: .scroll,
                layoutDirection: .rightToLeft
            ),
            -1
        )
        XCTAssertEqual(
            FlipBookNavigationPolicy.uiKitDataSourceLogicalDelta(
                edge: .before,
                transitionStyle: .pageCurl,
                layoutDirection: .rightToLeft
            ),
            -1
        )
        XCTAssertEqual(
            FlipBookNavigationPolicy.uiKitDataSourceLogicalDelta(
                edge: .before,
                transitionStyle: .scroll,
                layoutDirection: .leftToRight
            ),
            -1
        )
    }

    func testVisibleSpreadPositionUsesPrimaryLeaf() {
        let companion = FlipBookHostingController(
            pageID: AnyHashable(2),
            pane: .companion,
            rootView: AnyView(EmptyView())
        )
        let primary = FlipBookHostingController(
            pageID: AnyHashable(3),
            pane: .primary,
            rootView: AnyView(EmptyView())
        )

        XCTAssertEqual(
            FlipBookVisiblePosition.logicalIndex(
                in: [companion, primary],
                usesSpreadLeaves: true,
                indexByID: [AnyHashable(2): 1, AnyHashable(3): 2]
            ),
            2
        )
        XCTAssertEqual(
            FlipBookVisiblePosition.logicalIndex(
                in: [companion],
                usesSpreadLeaves: false,
                indexByID: [AnyHashable(2): 1, AnyHashable(3): 2]
            ),
            1
        )
    }

    func testProgrammaticTurnDirectionFollowsLogicalPageOrder() {
        XCTAssertTrue(
            FlipBookNavigationPolicy.programmaticDirectionIsForward(
                from: 0,
                to: 1
            )
        )
        XCTAssertFalse(
            FlipBookNavigationPolicy.programmaticDirectionIsForward(
                from: 1,
                to: 0
            )
        )
    }

    func testHebrewDataSourceEdgesKeepLogicalForwardOrder() {
        XCTAssertEqual(
            FlipBookNavigationPolicy.dataSourceLogicalDelta(edge: .before),
            -1
        )
        XCTAssertEqual(
            FlipBookNavigationPolicy.dataSourceLogicalDelta(edge: .after),
            1
        )
    }

    func testHebrewSpreadPlacesCompanionOnTheLeftAndPrimaryPerekOnTheRight() {
        XCTAssertEqual(
            FlipBookNavigationPolicy.spreadPaneOrder(layoutDirection: .rightToLeft),
            [.companion, .primary]
        )
        XCTAssertEqual(
            FlipBookNavigationPolicy.spreadPaneOrder(layoutDirection: .leftToRight),
            [.primary, .companion]
        )
    }

    func testHebrewSpreadNeighborsKeepCompanionAndPrimaryPairedByLogicalPage() {
        let acrossCompanion = FlipBookNavigationPolicy.spreadNeighbor(
            pageIndex: 4,
            pane: .companion,
            edge: .after,
            pageCount: 929,
            layoutDirection: .rightToLeft
        )
        let acrossPrimary = FlipBookNavigationPolicy.spreadNeighbor(
            pageIndex: 4,
            pane: .primary,
            edge: .after,
            pageCount: 929,
            layoutDirection: .rightToLeft
        )
        let backAcrossCompanion = FlipBookNavigationPolicy.spreadNeighbor(
            pageIndex: 4,
            pane: .companion,
            edge: .before,
            pageCount: 929,
            layoutDirection: .rightToLeft
        )

        XCTAssertEqual(acrossCompanion, FlipBookLeafLocation(pageIndex: 4, pane: .primary))
        XCTAssertEqual(acrossPrimary, FlipBookLeafLocation(pageIndex: 5, pane: .companion))
        XCTAssertEqual(backAcrossCompanion, FlipBookLeafLocation(pageIndex: 3, pane: .primary))
    }

    @MainActor
    func testDataUpdateRefreshesBothRealizedSpreadPanes() {
        let recorder = FlipBookRenderRecorder()
        let selection = Binding.constant(1)
        let pages = [FlipBookPageDescriptor(id: 1)]
        let configuration = FlipBookConfiguration.hebrew(usesSpread: true)
        let makeReader = { (version: Int) -> FlipBookReader<Int, Text> in
            FlipBookReader(
                pages: pages,
                selection: selection,
                configuration: configuration,
                content: { pageID, pane in
                    recorder.text(version: version, pageID: pageID, pane: pane)
                }
            )
        }
        let coordinator = FlipBookReaderCoordinator<Int, Text>()
        let container = FlipBookContainerViewController()

        coordinator.configure(container: container, parent: makeReader(0))
        recorder.removeAll()
        coordinator.configure(container: container, parent: makeReader(1))

        XCTAssertTrue(recorder.entries.contains("1-1-companion"))
        XCTAssertTrue(recorder.entries.contains("1-1-primary"))
    }

    func testRestorationStateAcceptsOnlyCurrentSchemaAndExistingPages() {
        let valid = FlipBookRestorationState(pageIndex: 2, usesSpread: true)
        XCTAssertEqual(valid.validated(pageCount: 929), valid)
        XCTAssertNil(FlipBookRestorationState(pageIndex: -1, usesSpread: false).validated(pageCount: 929))
        XCTAssertNil(FlipBookRestorationState(pageIndex: 929, usesSpread: false).validated(pageCount: 929))
        XCTAssertNil(
            FlipBookRestorationState(schema: 99, pageIndex: 2, usesSpread: false).validated(pageCount: 929)
        )
    }

    func testCancelledTurnResolvesOnceWithoutMutatingToTheTarget() {
        var tracker = FlipBookTurnTracker()
        let event = FlipBookTurnEvent(
            sourceIndex: 3,
            targetIndex: 4,
            pageID: AnyHashable(5),
            animated: true,
            interactive: true
        )
        tracker.begin(event)

        XCTAssertEqual(tracker.finish(completed: false), .cancelled(event))
        XCTAssertNil(tracker.finish(completed: false))
        XCTAssertFalse(tracker.hasPendingTurn)
    }

    func testCompletedTurnResolvesOnce() {
        var tracker = FlipBookTurnTracker()
        let event = FlipBookTurnEvent(
            sourceIndex: 3,
            targetIndex: 4,
            pageID: AnyHashable(5),
            animated: true,
            interactive: false
        )
        tracker.begin(event)

        XCTAssertEqual(tracker.finish(completed: true), .completed(event))
        XCTAssertNil(tracker.finish(completed: true))
    }

    func testScrollAnchorUsesThePasukIntersectingTheTopReadingEdge() {
        let frames = [
            1: CGRect(x: 0, y: -140, width: 320, height: 80),
            2: CGRect(x: 0, y: -30, width: 320, height: 80),
            3: CGRect(x: 0, y: 70, width: 320, height: 80)
        ]

        XCTAssertEqual(ReaderScrollAnchorPolicy.currentPasuk(frames: frames), 2)
    }

    func testScrollAnchorUsesFirstUpcomingPasukAtTheStart() {
        let frames = [
            1: CGRect(x: 0, y: 80, width: 320, height: 80),
            2: CGRect(x: 0, y: 180, width: 320, height: 80)
        ]

        XCTAssertEqual(ReaderScrollAnchorPolicy.currentPasuk(frames: frames), 1)
        XCTAssertNil(ReaderScrollAnchorPolicy.currentPasuk(frames: [:]))
    }

    func testInReaderTurnUpdatesCanonicalTargetWithoutArmingShellTransition() async {
        let coordinator = ShellNavigationCoordinator()
        let rootGeneration = await coordinator.completeStartup()
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: rootGeneration))
        let firstTarget = AppLinkTarget(perekID: 1)
        let push = await coordinator.performUser(.push(.calendarReader(firstTarget)))
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: push.generation))

        let secondTarget = AppLinkTarget(perekID: 2)
        let changed = await coordinator.updateCurrentReaderTarget(secondTarget)

        XCTAssertTrue(changed)
        let state = await coordinator.state()
        XCTAssertEqual(state.stack, [.calendarReader(secondTarget)])
        XCTAssertFalse(state.navigationInFlight)
        XCTAssertNil(state.currentGeneration)
    }

    func testInReaderTurnDoesNotMutateDuringShellTransition() async {
        let coordinator = ShellNavigationCoordinator()
        let rootGeneration = await coordinator.completeStartup()
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: rootGeneration))
        let firstTarget = AppLinkTarget(perekID: 1)
        let push = await coordinator.performUser(.push(.calendarReader(firstTarget)))

        let changed = await coordinator.updateCurrentReaderTarget(AppLinkTarget(perekID: 2))

        XCTAssertFalse(changed)
        await xctAssertTrueAsync(await coordinator.navigationDidSettle(expectedGeneration: push.generation))
        let state = await coordinator.state()
        XCTAssertEqual(state.stack, [.calendarReader(firstTarget)])
    }
}
