import Foundation
import SwiftUI
import TanahFeatureState
import UIKit

/// iOS 15 navigation composition edge. UIKit supplies real push/pop completion
/// and right-edge interactive Back while the feature-state coordinator remains
/// the canonical navigation model. The chrome itself is the platform navigation
/// bar rather than app-drawn header or capsule controls.
struct ShellNavigationController: UIViewControllerRepresentable {
    let model: ShellViewModel
    let rootContent: AnyView
    @Environment(\.sizeCategory) private var sizeCategory

    func makeCoordinator() -> Coordinator {
        Coordinator(model: model)
    }

    func makeUIViewController(context: Context) -> UINavigationController {
        let rootController = UIHostingController(rootView: rootContent.environment(\.font, AppTypography.font(.body)))
        rootController.view.backgroundColor = .clear
        Self.configureRootNavigationItem(rootController, coordinator: context.coordinator)

        let navigationController = UINavigationController(rootViewController: rootController)
        navigationController.setNavigationBarHidden(false, animated: false)
        navigationController.delegate = context.coordinator
        navigationController.interactivePopGestureRecognizer?.delegate = context.coordinator
        navigationController.view.backgroundColor = .systemBackground
        navigationController.view.semanticContentAttribute = .forceRightToLeft
        navigationController.navigationBar.semanticContentAttribute = .forceRightToLeft
        navigationController.navigationBar.prefersLargeTitles = true
        navigationController.navigationBar.tintColor = UIColor(
            red: 40 / 255,
            green: 102 / 255,
            blue: 231 / 255,
            alpha: 1
        )
        context.coordinator.updateTypography(on: navigationController.navigationBar, sizeCategory: sizeCategory)
        // Restored routes already exist when this controller is first created.
        // Install them before UIKit's initial didShow so that presentation is
        // not mistaken for a system Back pop of every restored destination.
        context.coordinator.synchronize(navigationController: navigationController, allowsAnimatedTransitions: false)
        ShellNavigationUITestProbe.update(navigationController: navigationController, model: model)
        return navigationController
    }

    func updateUIViewController(_ navigationController: UINavigationController, context: Context) {
        context.coordinator.updateTypography(on: navigationController.navigationBar, sizeCategory: sizeCategory)
        context.coordinator.synchronize(navigationController: navigationController)
        ShellNavigationUITestProbe.update(navigationController: navigationController, model: model)
    }

    final class Coordinator: NSObject, UINavigationControllerDelegate, UIGestureRecognizerDelegate {
        private var navigationSizeCategory: ContentSizeCategory?

        private let model: ShellViewModel
        private weak var navigationController: UINavigationController?
        private var routes: [ShellRoute] = []
        private var appliedControllers: [UIViewController] = []
        private var isApplyingModelTransition = false
        private var platformPopInFlight = false
        private var platformPoppedController: UIViewController?
        private var platformPoppedRoute: ShellRoute?
        private var cancelledPlatformPopController: UIViewController?

        init(model: ShellViewModel) {
            self.model = model
        }

        @objc func openPreferences() {
            model.activate(route: .preferences)
        }

        @objc func goHome() {
            model.goHome()
        }

        @objc func performNativeBack() {
            model.goBack()
        }

        // UIKit disables the edge-swipe pop gesture when a custom item replaces the
        // stock back button; delegating it here restores the system gesture, limited
        // to settled presentations that can actually pop.
        func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
            guard let navigationController else {
                return false
            }
            return interactivePopEligible(in: navigationController, model: model)
        }

        // Replacing the system delegate to re-enable the custom-back-button pop
        // drops UIKit's built-in coexistence with scroll views; allow it for
        // scrollable destinations without page turns. Reader scroll surfaces
        // use the same class but must not invite a shell pop during a page turn.
        func gestureRecognizer(
            _ gestureRecognizer: UIGestureRecognizer,
            shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer
        ) -> Bool {
            guard let interactivePop = navigationController?.interactivePopGestureRecognizer,
                gestureRecognizer == interactivePop,
                otherGestureRecognizer.view is UIScrollView
            else {
                return false
            }
            switch model.navigationPath.last {
            case .search, .authors, .authorDetail, .articleDetail:
                return true
            default:
                return false
            }
        }

        func synchronize(navigationController: UINavigationController, allowsAnimatedTransitions: Bool = true) {
            self.navigationController = navigationController
            if appliedControllers.isEmpty {
                appliedControllers = navigationController.viewControllers
            }
            let desiredRoutes = model.navigationPath
            guard desiredRoutes != routes else {
                return
            }

            // Only a completed turn may update in place; an in-flight shell
            // navigation still needs UIKit's didShow completion edge.
            let isInPlaceRetarget =
                !model.navigationInFlight
                && isInPlaceReaderRetarget(from: routes, to: desiredRoutes)
            let changedRetargetIndexes =
                isInPlaceRetarget
                ? desiredRoutes.indices.filter { routes[$0] != desiredRoutes[$0] }
                : []
            let canApplyRetargetInPlace =
                isInPlaceRetarget
                && changedRetargetIndexes.allSatisfy { index in
                    let controllerIndex = index + 1
                    return navigationController.viewControllers.indices.contains(controllerIndex)
                        && navigationController.viewControllers[controllerIndex] is UIHostingController<AnyView>
                }
            if canApplyRetargetInPlace {
                for index in changedRetargetIndexes {
                    let controller = navigationController.viewControllers[index + 1] as? UIHostingController<AnyView>
                    controller?.rootView = destinationView(for: desiredRoutes[index])
                    if let controller {
                        ShellNavigationController.configureDestinationNavigationItem(
                            controller,
                            route: desiredRoutes[index],
                            coordinator: self
                        )
                    }
                }
                routes = desiredRoutes
                return
            }

            let commonCount = commonPrefixCount(routes, desiredRoutes)
            var controllers = Array(navigationController.viewControllers.prefix(commonCount + 1))
            for index in commonCount..<desiredRoutes.count {
                controllers.append(makeController(route: desiredRoutes[index]))
            }
            let animated = allowsAnimatedTransitions && isSimplePushOrPop(from: routes, to: desiredRoutes)
            routes = desiredRoutes
            appliedControllers = controllers
            isApplyingModelTransition = true
            navigationController.setViewControllers(controllers, animated: animated)
            isApplyingModelTransition = false
        }

        func navigationController(
            _ navigationController: UINavigationController,
            willShow viewController: UIViewController,
            animated: Bool
        ) {
            guard !isApplyingModelTransition,
                !platformPopInFlight,
                let transitionCoordinator = navigationController.transitionCoordinator,
                transitionCoordinator.initiallyInteractive,
                let fromController = transitionCoordinator.viewController(forKey: .from),
                let toController = transitionCoordinator.viewController(forKey: .to),
                viewController === toController,
                fromController !== toController,
                let fromIndex = appliedControllers.firstIndex(where: { $0 === fromController }),
                let toIndex = appliedControllers.firstIndex(where: { $0 === toController }),
                toIndex == fromIndex - 1,
                routes.indices.contains(fromIndex - 1)
            else {
                return
            }

            platformPopInFlight = true
            platformPoppedController = fromController
            platformPoppedRoute = routes[fromIndex - 1]
            model.systemBackDidBegin(poppedRoute: routes[fromIndex - 1])
            _ = transitionCoordinator.animate(alongsideTransition: nil) { [weak self] context in
                guard context.isCancelled,
                    let self,
                    let navigationController = self.navigationController
                else {
                    return
                }
                self.finishCancelledPlatformPop(navigationController: navigationController)
            }
        }

        func navigationController(
            _ navigationController: UINavigationController,
            didShow viewController: UIViewController,
            animated: Bool
        ) {
            defer { ShellNavigationUITestProbe.update(navigationController: navigationController, model: model) }
            if viewController !== navigationController.viewControllers.first {
                // Reassert after presentation so the stock button cannot duplicate
                // the automation-identified replacement.
                viewController.navigationItem.hidesBackButton = true
                viewController.navigationItem.leftItemsSupplementBackButton = false
            }
            if let cancelledController = cancelledPlatformPopController {
                cancelledPlatformPopController = nil
                appliedControllers = navigationController.viewControllers
                if viewController === cancelledController {
                    return
                }
            }
            if platformPopInFlight {
                let popCompleted =
                    platformPoppedController.map { poppedController in
                        !navigationController.viewControllers.contains(where: { $0 === poppedController })
                    } ?? false
                let poppedRoute = platformPoppedRoute
                platformPopInFlight = false
                platformPoppedController = nil
                platformPoppedRoute = nil
                appliedControllers = navigationController.viewControllers

                if popCompleted {
                    if let poppedRoute, let poppedIndex = routes.lastIndex(of: poppedRoute) {
                        routes.remove(at: poppedIndex)
                    }
                    model.systemBackAlreadyPresented()
                } else {
                    model.systemBackCancelled()
                }
                return
            }

            model.navigationPresentationDidSettle()
            appliedControllers = navigationController.viewControllers
        }

        private func finishCancelledPlatformPop(navigationController: UINavigationController) {
            guard platformPopInFlight else {
                return
            }
            platformPopInFlight = false
            cancelledPlatformPopController = platformPoppedController
            platformPoppedController = nil
            platformPoppedRoute = nil
            appliedControllers = navigationController.viewControllers
            model.systemBackCancelled()
        }

        private func makeController(route: ShellRoute) -> UIViewController {
            let controller = UIHostingController(rootView: destinationView(for: route))
            controller.view.backgroundColor = .systemBackground
            ShellNavigationController.configureDestinationNavigationItem(controller, route: route, coordinator: self)
            return controller
        }

        private func isInPlaceReaderRetarget(from oldRoutes: [ShellRoute], to newRoutes: [ShellRoute]) -> Bool {
            guard oldRoutes.count == newRoutes.count else {
                return false
            }
            return zip(oldRoutes, newRoutes).allSatisfy { oldRoute, newRoute in
                oldRoute == newRoute
                    || (oldRoute.isReader && newRoute.isReader && oldRoute.routeName == newRoute.routeName)
            }
        }

        private func commonPrefixCount(_ first: [ShellRoute], _ second: [ShellRoute]) -> Int {
            var count = 0
            while count < first.count, count < second.count, first[count] == second[count] {
                count += 1
            }
            return count
        }

        private func isSimplePushOrPop(from oldRoutes: [ShellRoute], to newRoutes: [ShellRoute]) -> Bool {
            guard !UIAccessibility.isReduceMotionEnabled else { return false }
            if newRoutes.count > oldRoutes.count {
                return Array(newRoutes.prefix(oldRoutes.count)) == oldRoutes
            }
            if newRoutes.count < oldRoutes.count {
                return Array(oldRoutes.prefix(newRoutes.count)) == newRoutes
            }
            return false
        }
    }
}

@MainActor
private func interactivePopEligible(in navigationController: UINavigationController, model: ShellViewModel) -> Bool {
    ShellInteractivePopEligibility.isEligible(
        controllerCount: navigationController.viewControllers.count,
        hasActiveTransition: navigationController.transitionCoordinator != nil,
        navigationInFlight: model.navigationInFlight
    )
}

/// UI-test-only transparent probe view. It is installed only in the isolated
/// UI-test environment, leaving production visuals and VoiceOver unchanged.
private enum ShellNavigationUITestProbe {
    static let identifier = "ShellNavigationInteractionProbe"
    static let readyValue = "interactive-pop-ready", blockedValue = "interactive-pop-blocked"
    static let probeTag = 9_294_640

    @MainActor
    static func update(navigationController: UINavigationController, model: ShellViewModel) {
        guard ProcessInfo.processInfo.environment["TANAH_UI_TEST_STATE_ID"] != nil else { return }
        let probe = probeView(in: navigationController)
        probe.accessibilityValue =
            interactivePopEligible(in: navigationController, model: model) ? readyValue : blockedValue
    }

    @MainActor
    private static func probeView(in navigationController: UINavigationController) -> UIView {
        if let existing = navigationController.view.subviews.first(where: { $0.tag == probeTag }) { return existing }
        let probe = UIView(frame: CGRect(x: 0, y: 0, width: 1, height: 1))
        probe.tag = probeTag
        probe.backgroundColor = .clear
        probe.isUserInteractionEnabled = false
        probe.isAccessibilityElement = true
        probe.accessibilityIdentifier = identifier
        navigationController.view.addSubview(probe)
        return probe
    }
}

extension ShellNavigationController {
    fileprivate static func configureRootNavigationItem(_ controller: UIViewController, coordinator: Coordinator) {
        controller.navigationItem.title = "על הפרק"
        controller.navigationItem.largeTitleDisplayMode = .always

        let preferences = UIBarButtonItem(
            image: UIImage(systemName: "gearshape"),
            style: .plain,
            target: coordinator,
            action: #selector(Coordinator.openPreferences)
        )
        preferences.accessibilityLabel = "העדפות"
        preferences.accessibilityIdentifier = "HomePreferences"
        controller.navigationItem.rightBarButtonItem = preferences
    }

    fileprivate static func configureDestinationNavigationItem(
        _ controller: UIViewController,
        route: ShellRoute,
        coordinator: Coordinator
    ) {
        controller.navigationItem.title = route.navigationTitle
        controller.navigationItem.largeTitleDisplayMode = .never
        controller.navigationItem.hidesBackButton = true
        controller.navigationItem.leftItemsSupplementBackButton = false
        controller.navigationItem.leftBarButtonItem = makeBackBarButtonItem(coordinator: coordinator)

        let home = UIBarButtonItem(
            image: UIImage(systemName: "house"),
            style: .plain,
            target: coordinator,
            action: #selector(Coordinator.goHome)
        )
        home.accessibilityLabel = "מסך הבית"
        home.accessibilityIdentifier = "TopBarHomeButton"
        controller.navigationItem.rightBarButtonItem = home
    }

    fileprivate static func makeBackBarButtonItem(coordinator: Coordinator) -> UIBarButtonItem {
        let back = UIBarButtonItem(
            image: UIImage(systemName: "chevron.backward"),
            style: .plain,
            target: coordinator,
            action: #selector(Coordinator.performNativeBack)
        )
        back.accessibilityLabel = "חזרה"
        back.accessibilityIdentifier = "TopBarBackButton"
        return back
    }
}

extension ShellNavigationController.Coordinator {
    fileprivate func updateTypography(on bar: UINavigationBar, sizeCategory: ContentSizeCategory) {
        guard navigationSizeCategory != sizeCategory else { return }
        navigationSizeCategory = sizeCategory
        let traits = UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(sizeCategory))
        AppTypography.applyNavigationAppearance(to: bar, compatibleWith: traits)
    }

    fileprivate func destinationView(for route: ShellRoute) -> AnyView {
        AnyView(ShellDestinationView(route: route, viewModel: model).environment(\.font, AppTypography.font(.body)))
    }
}
