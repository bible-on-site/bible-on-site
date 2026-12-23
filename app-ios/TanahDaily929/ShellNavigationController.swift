import SwiftUI
import TanahFeatureState
import UIKit

/// iOS 15 navigation composition edge. UIKit supplies real push/pop completion
/// and right-edge interactive Back while the feature-state coordinator remains
/// the canonical navigation model.
struct ShellNavigationController: UIViewControllerRepresentable {
    let model: ShellViewModel
    let rootContent: AnyView

    func makeCoordinator() -> Coordinator {
        Coordinator(model: model)
    }

    func makeUIViewController(context: Context) -> UINavigationController {
        let rootController = UIHostingController(rootView: rootContent)
        rootController.view.backgroundColor = .clear
        let navigationController = UINavigationController(rootViewController: rootController)
        navigationController.setNavigationBarHidden(true, animated: false)
        navigationController.delegate = context.coordinator
        navigationController.view.backgroundColor = .systemBackground
        navigationController.view.semanticContentAttribute = .forceRightToLeft
        navigationController.navigationBar.semanticContentAttribute = .forceRightToLeft
        return navigationController
    }

    func updateUIViewController(_ navigationController: UINavigationController, context: Context) {
        context.coordinator.synchronize(navigationController: navigationController)
    }

    final class Coordinator: NSObject, UINavigationControllerDelegate {
        private let model: ShellViewModel
        private var routes: [ShellRoute] = []

        init(model: ShellViewModel) {
            self.model = model
        }

        func synchronize(navigationController: UINavigationController) {
            let desiredRoutes = model.navigationPath
            guard desiredRoutes != routes else {
                return
            }

            let commonCount = commonPrefixCount(routes, desiredRoutes)
            var controllers = Array(navigationController.viewControllers.prefix(commonCount + 1))
            for index in commonCount..<desiredRoutes.count {
                controllers.append(makeController(route: desiredRoutes[index]))
            }
            let animated = isSimplePushOrPop(from: routes, to: desiredRoutes)
            routes = desiredRoutes
            navigationController.setViewControllers(controllers, animated: animated)
        }

        func navigationController(
            _ navigationController: UINavigationController,
            didShow viewController: UIViewController,
            animated: Bool
        ) {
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
            return controller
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
