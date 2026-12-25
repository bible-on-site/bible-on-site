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

    func makeCoordinator() -> Coordinator {
        Coordinator(model: model)
    }

    func makeUIViewController(context: Context) -> UINavigationController {
        let rootController = UIHostingController(rootView: rootContent)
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
        let appearance = UINavigationBarAppearance()
        appearance.configureWithDefaultBackground()
        navigationController.navigationBar.standardAppearance = appearance
        navigationController.navigationBar.compactAppearance = appearance
        navigationController.navigationBar.scrollEdgeAppearance = appearance
        // Restored routes already exist when this controller is first created.
        // Install them before UIKit's initial didShow so that presentation is
        // not mistaken for a system Back pop of every restored destination.
        context.coordinator.synchronize(navigationController: navigationController, allowsAnimatedTransitions: false)
        return navigationController
    }

    func updateUIViewController(_ navigationController: UINavigationController, context: Context) {
        context.coordinator.synchronize(navigationController: navigationController)
    }

    private static func configureRootNavigationItem(_ controller: UIViewController, coordinator: Coordinator) {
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

    private static func configureDestinationNavigationItem(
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

    private static func makeBackBarButtonItem(coordinator: Coordinator) -> UIBarButtonItem {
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

    final class Coordinator: NSObject, UINavigationControllerDelegate, UIGestureRecognizerDelegate {
        private let model: ShellViewModel
        private weak var navigationController: UINavigationController?
        private var routes: [ShellRoute] = []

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
            navigationController?.popViewController(animated: true)
        }

        // UIKit disables the edge-swipe pop gesture when a custom item replaces the
        // stock back button; delegating it here restores the system gesture, limited
        // to settled presentations that can actually pop.
        func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
            guard let navigationController else {
                return false
            }
            return navigationController.viewControllers.count > 1
                && navigationController.transitionCoordinator == nil
                && !model.navigationInFlight
        }

        // Replacing the system delegate to re-enable the custom-back-button pop
        // drops UIKit's built-in coexistence with scroll views. Search is a
        // full-screen SwiftUI scroll container, so without this the trailing-edge
        // drag is claimed as vertical scrolling and never reaches the pop
        // transition. Scope coexistence to Search itself: reader scroll surfaces
        // use the same class but must not invite a shell pop during a page turn.
        func gestureRecognizer(
            _ gestureRecognizer: UIGestureRecognizer,
            shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer
        ) -> Bool {
            guard let interactivePop = navigationController?.interactivePopGestureRecognizer,
                gestureRecognizer == interactivePop,
                otherGestureRecognizer.view is UIScrollView,
                model.navigationPath.last == .search
            else {
                return false
            }
            return true
        }

        func synchronize(navigationController: UINavigationController, allowsAnimatedTransitions: Bool = true) {
            self.navigationController = navigationController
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
                    controller?.rootView = AnyView(ShellDestinationView(route: desiredRoutes[index], viewModel: model))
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
            navigationController.setViewControllers(controllers, animated: animated)
        }

        func navigationController(
            _ navigationController: UINavigationController,
            didShow viewController: UIViewController,
            animated: Bool
        ) {
            if viewController !== navigationController.viewControllers.first {
                // Reassert after presentation so the stock button cannot duplicate
                // the automation-identified replacement.
                viewController.navigationItem.hidesBackButton = true
                viewController.navigationItem.leftItemsSupplementBackButton = false
            }
            model.navigationPresentationDidSettle()
            let actualRouteCount = max(0, navigationController.viewControllers.count - 1)
            guard actualRouteCount < routes.count else {
                return
            }

            let removedCount = routes.count - actualRouteCount
            routes = Array(routes.prefix(actualRouteCount))
            for _ in 0..<removedCount {
                model.systemBackAlreadyPresented()
            }
        }

        private func makeController(route: ShellRoute) -> UIViewController {
            let controller = UIHostingController(
                rootView: AnyView(ShellDestinationView(route: route, viewModel: model))
            )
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
