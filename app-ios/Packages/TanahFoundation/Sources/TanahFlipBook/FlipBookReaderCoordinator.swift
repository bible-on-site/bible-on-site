import SwiftUI
import UIKit

public final class FlipBookReaderCoordinator<ID: Hashable, Content: View>:
    NSObject, UIPageViewControllerDataSource, UIPageViewControllerDelegate
{
    private var pages: [FlipBookPageDescriptor<ID>] = []
    private let realizedControllers = NSHashTable<FlipBookHostingController>.weakObjects()
    private var indexByID: [AnyHashable: Int] = [:]
    private var content: ((ID, FlipBookPane) -> Content)?
    private var selection: Binding<ID>?
    private var configuration = FlipBookConfiguration()
    private var pageController: UIPageViewController?
    private var currentIndex = 0
    private var turnTracker = FlipBookTurnTracker()
    private var appliedInitialRestoration = false
    private var lastPublishedRestoration: FlipBookRestorationState?
    private var onTurnCompleted: ((FlipBookTurnEvent) -> Void)?
    private var onTurnCancelled: ((FlipBookTurnEvent) -> Void)?
    private var onRestorationStateChange: ((FlipBookRestorationState) -> Void)?
    private var onStateRestored: ((FlipBookRestorationState) -> Void)?
    private weak var boundTurnController: FlipBookTurnController?

    func configure(container: FlipBookContainerViewController, parent: FlipBookReader<ID, Content>) {
        pages = parent.pages
        indexByID = Dictionary(
            uniqueKeysWithValues: parent.pages.enumerated().map { (AnyHashable($0.element.id), $0.offset) })
        content = parent.content
        selection = parent.$selection
        onTurnCompleted = parent.onTurnCompleted
        onTurnCancelled = parent.onTurnCancelled
        onRestorationStateChange = parent.onRestorationStateChange
        onStateRestored = parent.onStateRestored
        bindTurnController(parent.turnController)

        guard !pages.isEmpty else {
            return
        }

        let configurationChanged = self.configuration != parent.configuration || pageController == nil
        self.configuration = parent.configuration
        if configurationChanged {
            installPageController(in: container)
        }

        let desiredIndex = initialDesiredIndex(parent: parent)
        if configurationChanged {
            presentPage(index: desiredIndex, animated: false, interactive: false, tracksTurn: false, force: true)
        } else if desiredIndex != currentIndex, !turnTracker.hasPendingTurn {
            presentPage(index: desiredIndex, animated: true, interactive: false, tracksTurn: true)
        } else {
            refreshVisibleControllers()
        }
    }

    public func pageViewController(
        _ pageViewController: UIPageViewController,
        viewControllerBefore viewController: UIViewController
    ) -> UIViewController? {
        neighboringController(for: viewController, edge: .before)
    }

    public func pageViewController(
        _ pageViewController: UIPageViewController,
        viewControllerAfter viewController: UIViewController
    ) -> UIViewController? {
        neighboringController(for: viewController, edge: .after)
    }

    public func pageViewController(
        _ pageViewController: UIPageViewController,
        willTransitionTo pendingViewControllers: [UIViewController]
    ) {
        guard !turnTracker.hasPendingTurn,
            let targetIndex = pendingViewControllers.compactMap({ index(of: $0) }).first
        else {
            return
        }
        turnTracker.begin(makeEvent(targetIndex: targetIndex, animated: true, interactive: true))
    }

    public func pageViewController(
        _ pageViewController: UIPageViewController,
        didFinishAnimating finished: Bool,
        previousViewControllers: [UIViewController],
        transitionCompleted completed: Bool
    ) {
        let visibleControllers = completed ? pageViewController.viewControllers ?? [] : previousViewControllers
        synchronizeVisiblePosition(in: visibleControllers)
        finishPendingTurn(completed: completed, visibleViewControllers: pageViewController.viewControllers ?? [])
    }
}

extension FlipBookReaderCoordinator {
    fileprivate func bindTurnController(_ controller: FlipBookTurnController?) {
        guard boundTurnController !== controller else {
            return
        }
        boundTurnController?.unbind()
        boundTurnController = controller
        controller?.bind { [weak self] action in
            self?.perform(action)
        }
    }

    fileprivate func perform(_ action: FlipBookTurnController.Action) {
        switch action {
        case .forward(let animated):
            presentPage(index: currentIndex + 1, animated: animated, interactive: false, tracksTurn: true)
        case .backward(let animated):
            presentPage(index: currentIndex - 1, animated: animated, interactive: false, tracksTurn: true)
        case .page(let id, let animated):
            guard let index = indexByID[id] else {
                return
            }
            presentPage(index: index, animated: animated, interactive: false, tracksTurn: true)
        case .restore(let state):
            guard let restored = state.validated(pageCount: pages.count) else {
                return
            }
            presentPage(
                index: restored.pageIndex, animated: false, interactive: false, tracksTurn: false, force: true)
            onStateRestored?(restored)
        }
    }

    fileprivate func initialDesiredIndex(parent: FlipBookReader<ID, Content>) -> Int {
        if !appliedInitialRestoration,
            let restored = parent.restorationState?.validated(pageCount: pages.count)
        {
            appliedInitialRestoration = true
            onStateRestored?(restored)
            return restored.pageIndex
        }
        appliedInitialRestoration = true
        guard let selectedID = selection?.wrappedValue,
            let index = indexByID[AnyHashable(selectedID)]
        else {
            return min(max(currentIndex, 0), pages.count - 1)
        }
        return index
    }

    fileprivate func installPageController(in container: FlipBookContainerViewController) {
        let controller = UIPageViewController(
            transitionStyle: uiKitTransitionStyle,
            navigationOrientation: .horizontal,
            options: [.spineLocation: NSNumber(value: uiKitSpineLocation.rawValue)]
        )
        controller.dataSource = self
        controller.delegate = self
        controller.isDoubleSided = usesSpreadLeaves && configuration.doubleSided
        controller.view.backgroundColor = .clear
        controller.view.semanticContentAttribute =
            configuration.layoutDirection == .rightToLeft ? .forceRightToLeft : .forceLeftToRight
        controller.view.accessibilityIdentifier = container.view.accessibilityIdentifier
        pageController = controller
        container.install(controller)
    }

    fileprivate var uiKitTransitionStyle: UIPageViewController.TransitionStyle {
        switch configuration.transitionStyle {
        case .pageCurl: return .pageCurl
        case .scroll: return .scroll
        }
    }

    fileprivate var uiKitSpineLocation: UIPageViewController.SpineLocation {
        guard configuration.transitionStyle == .pageCurl else {
            return .none
        }
        switch configuration.spineLocation {
        case .minimum: return .min
        case .midpoint: return .mid
        case .maximum: return .max
        }
    }

    fileprivate func presentPage(
        index requestedIndex: Int,
        animated: Bool,
        interactive: Bool,
        tracksTurn: Bool,
        force: Bool = false
    ) {
        guard let pageController,
            pages.indices.contains(requestedIndex),
            force || requestedIndex != currentIndex || pageController.viewControllers?.isEmpty != false
        else {
            return
        }
        let event = makeEvent(targetIndex: requestedIndex, animated: animated, interactive: interactive)
        if tracksTurn {
            turnTracker.begin(event)
        } else {
            turnTracker.cancelPending()
        }
        let direction = uiKitDirection(from: currentIndex, to: requestedIndex)
        let controllers = viewControllersForPage(index: requestedIndex)
        let completion: (Bool) -> Void = { [weak self] finished in
            guard let self else {
                return
            }
            if tracksTurn {
                finishPendingTurn(completed: finished, visibleViewControllers: pageController.viewControllers ?? [])
            } else {
                currentIndex = requestedIndex
                publishRestorationStateIfNeeded()
            }
        }
        pageController.setViewControllers(
            controllers,
            direction: direction,
            animated: animated,
            completion: completion
        )
        if !animated, !tracksTurn {
            currentIndex = requestedIndex
            publishRestorationStateIfNeeded()
        }
    }

    fileprivate func finishPendingTurn(completed: Bool, visibleViewControllers: [UIViewController] = []) {
        guard let resolution = turnTracker.finish(completed: completed) else {
            return
        }
        switch resolution {
        case .completed(let pendingEvent):
            var event = pendingEvent
            let displayedIndex = synchronizeVisiblePosition(
                in: visibleViewControllers,
                fallback: pendingEvent.targetIndex
            )
            if displayedIndex != pendingEvent.targetIndex {
                event = FlipBookTurnEvent(
                    sourceIndex: pendingEvent.sourceIndex,
                    targetIndex: displayedIndex,
                    pageID: pages.indices.contains(displayedIndex)
                        ? AnyHashable(pages[displayedIndex].id) : AnyHashable(-1),
                    animated: pendingEvent.animated,
                    interactive: pendingEvent.interactive
                )
            }
            onTurnCompleted?(event)
        case .cancelled(let event):
            publishRestorationStateIfNeeded()
            onTurnCancelled?(event)
        }
    }

    fileprivate func makeEvent(targetIndex: Int, animated: Bool, interactive: Bool) -> FlipBookTurnEvent {
        FlipBookTurnEvent(
            sourceIndex: currentIndex,
            targetIndex: targetIndex,
            pageID: pages.indices.contains(targetIndex) ? AnyHashable(pages[targetIndex].id) : AnyHashable(-1),
            animated: animated,
            interactive: interactive
        )
    }

    fileprivate func uiKitDirection(
        from sourceIndex: Int,
        to targetIndex: Int
    ) -> UIPageViewController.NavigationDirection {
        let forward = FlipBookNavigationPolicy.programmaticDirectionIsForward(
            from: sourceIndex,
            to: targetIndex
        )
        return forward ? .forward : .reverse
    }

    fileprivate func neighboringController(
        for viewController: UIViewController,
        edge: FlipBookDataSourceEdge
    ) -> UIViewController? {
        guard let hosted = viewController as? FlipBookHostingController,
            let index = index(of: hosted)
        else {
            return nil
        }
        if usesSpreadLeaves {
            guard let pane = hosted.pane,
                let neighbor = FlipBookNavigationPolicy.spreadNeighbor(
                    pageIndex: index,
                    pane: pane,
                    edge: edge,
                    pageCount: pages.count,
                    layoutDirection: configuration.layoutDirection
                )
            else {
                return nil
            }
            return hostingController(page: pages[neighbor.pageIndex], pane: neighbor.pane)
        }
        let delta = FlipBookNavigationPolicy.uiKitDataSourceLogicalDelta(
            edge: edge,
            transitionStyle: configuration.transitionStyle,
            layoutDirection: configuration.layoutDirection
        )
        let targetIndex = index + delta
        guard pages.indices.contains(targetIndex) else {
            return nil
        }
        return hostingController(page: pages[targetIndex], pane: hosted.pane)
    }

    @discardableResult
    fileprivate func synchronizeVisiblePosition(
        in viewControllers: [UIViewController],
        fallback: Int? = nil
    ) -> Int {
        let displayedIndex =
            FlipBookVisiblePosition.logicalIndex(
                in: viewControllers,
                usesSpreadLeaves: usesSpreadLeaves,
                indexByID: indexByID
            ) ?? fallback ?? currentIndex
        currentIndex = displayedIndex
        if pages.indices.contains(displayedIndex),
            let selectedID = selection?.wrappedValue,
            selectedID != pages[displayedIndex].id
        {
            selection?.wrappedValue = pages[displayedIndex].id
        }
        publishRestorationStateIfNeeded()
        return displayedIndex
    }

    fileprivate func index(of viewController: UIViewController) -> Int? {
        guard let hosted = viewController as? FlipBookHostingController else {
            return nil
        }
        return indexByID[hosted.pageID]
    }

    fileprivate var usesSpreadLeaves: Bool {
        configuration.usesSpread && configuration.transitionStyle == .pageCurl
    }

    fileprivate func viewControllersForPage(index: Int) -> [UIViewController] {
        let page = pages[index]
        guard configuration.usesSpread else {
            return [hostingController(page: page, pane: .primary)]
        }
        guard usesSpreadLeaves else {
            return [hostingController(page: page, pane: nil)]
        }
        return FlipBookNavigationPolicy.spreadPaneOrder(layoutDirection: configuration.layoutDirection)
            .map { pane in hostingController(page: page, pane: pane) }
    }

    fileprivate func hostingController(page: FlipBookPageDescriptor<ID>, pane: FlipBookPane?) -> UIViewController {
        let controller = FlipBookHostingController(
            pageID: AnyHashable(page.id),
            pane: pane,
            rootView: renderedView(page: page, pane: pane)
        )
        realizedControllers.add(controller)
        return controller
    }

    fileprivate func renderedView(page: FlipBookPageDescriptor<ID>, pane: FlipBookPane?) -> AnyView {
        guard let content else {
            return AnyView(EmptyView())
        }
        if let pane {
            return AnyView(content(page.id, pane))
        }
        return AnyView(
            FlipBookSpreadComposite(
                layoutDirection: configuration.layoutDirection,
                companion: content(page.id, .companion),
                primary: content(page.id, .primary)
            )
        )
    }

    fileprivate func refreshVisibleControllers() {
        // UIKit can omit the companion leaf from a centered spread's viewControllers.
        for hosted in realizedControllers.allObjects {
            guard let index = index(of: hosted) else {
                continue
            }
            hosted.rootView = renderedView(page: pages[index], pane: hosted.pane)
        }
    }

    fileprivate func publishRestorationStateIfNeeded(force: Bool = false) {
        guard pages.indices.contains(currentIndex) else {
            return
        }
        let state = FlipBookRestorationState(pageIndex: currentIndex, usesSpread: configuration.usesSpread)
        guard force || state != lastPublishedRestoration else {
            return
        }
        lastPublishedRestoration = state
        onRestorationStateChange?(state)
    }
}
