import Foundation

import TanahFeatureState

import UIKit

/// UI-test-only transparent probe views. They are installed only in the isolated
/// UI-test environment, leaving production visuals and VoiceOver unchanged.
@MainActor
func interactivePopEligible(in navigationController: UINavigationController, model: ShellViewModel) -> Bool {
    ShellInteractivePopEligibility.isEligible(
        controllerCount: navigationController.viewControllers.count,
        hasActiveTransition: navigationController.transitionCoordinator != nil,
        navigationInFlight: model.navigationInFlight
    )
}
enum ShellNavigationUITestProbe {
    static let popIdentifier = "ShellNavigationInteractionProbe"
    static let idleIdentifier = "ShellNavigationIdleProbe"
    static let readyValue = "interactive-pop-ready", blockedValue = "interactive-pop-blocked"
    static let idleValue = "navigation-idle", busyValue = "navigation-busy"
    static let popProbeTag = 9_294_640
    static let idleProbeTag = 9_294_641

    @MainActor
    static func update(navigationController: UINavigationController, model: ShellViewModel) {
        guard ProcessInfo.processInfo.environment["TANAH_UI_TEST_STATE_ID"] != nil else { return }
        let popProbe = probeView(in: navigationController, tag: popProbeTag, identifier: popIdentifier)
        popProbe.accessibilityValue =
            interactivePopEligible(in: navigationController, model: model) ? readyValue : blockedValue
        let idle = ShellInteractivePopEligibility.isIdle(
            hasActiveTransition: navigationController.transitionCoordinator != nil,
            navigationInFlight: model.navigationInFlight
        )
        let idleProbe = probeView(in: navigationController, tag: idleProbeTag, identifier: idleIdentifier)
        idleProbe.accessibilityValue = idle ? idleValue : busyValue
        if let transitionCoordinator = navigationController.transitionCoordinator {
            // UIKit can still vend the active coordinator while didShow/model updates run.
            // Re-sample after the transition completes instead of freezing the probe as busy.
            _ = transitionCoordinator.animate(alongsideTransition: nil) { _ in
                DispatchQueue.main.async {
                    update(navigationController: navigationController, model: model)
                }
            }
        }
    }

    @MainActor
    private static func probeView(in navigationController: UINavigationController, tag: Int, identifier: String)
        -> UIView
    {
        if let existing = navigationController.view.subviews.first(where: { $0.tag == tag }) { return existing }
        let probe = UIView(frame: CGRect(x: 0, y: 0, width: 1, height: 1))
        probe.tag = tag
        probe.backgroundColor = .clear
        probe.isUserInteractionEnabled = false
        probe.isAccessibilityElement = true
        probe.accessibilityIdentifier = identifier
        navigationController.view.addSubview(probe)
        return probe
    }
}
