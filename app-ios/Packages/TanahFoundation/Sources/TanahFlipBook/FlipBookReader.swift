import SwiftUI
import UIKit

public final class FlipBookContainerViewController: UIViewController {
    private weak var hostedPageController: UIPageViewController?

    func install(_ pageController: UIPageViewController) {
        guard hostedPageController !== pageController else {
            return
        }
        if let existing = hostedPageController {
            existing.willMove(toParent: nil)
            existing.view.removeFromSuperview()
            existing.removeFromParent()
        }

        addChild(pageController)
        pageController.view.frame = view.bounds
        pageController.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(pageController.view)
        pageController.didMove(toParent: self)
        hostedPageController = pageController
    }
}

final class FlipBookHostingController: UIHostingController<AnyView> {
    let pageID: AnyHashable
    let pane: FlipBookPane?

    init(pageID: AnyHashable, pane: FlipBookPane?, rootView: AnyView) {
        self.pageID = pageID
        self.pane = pane
        super.init(rootView: rootView)
        view.backgroundColor = .clear
    }

    @available(*, unavailable)
    required dynamic init?(coder aDecoder: NSCoder) {
        fatalError("init(coder:) is unavailable")
    }
}

public struct FlipBookReader<ID: Hashable, Content: View>: UIViewControllerRepresentable {
    @Binding var selection: ID

    let pages: [FlipBookPageDescriptor<ID>]
    let configuration: FlipBookConfiguration
    let turnController: FlipBookTurnController?
    let restorationState: FlipBookRestorationState?
    let accessibilityIdentifier: String
    let onTurnCompleted: ((FlipBookTurnEvent) -> Void)?
    let onTurnCancelled: ((FlipBookTurnEvent) -> Void)?
    let onRestorationStateChange: ((FlipBookRestorationState) -> Void)?
    let onStateRestored: ((FlipBookRestorationState) -> Void)?
    let content: (ID, FlipBookPane) -> Content

    public init(
        pages: [FlipBookPageDescriptor<ID>],
        selection: Binding<ID>,
        configuration: FlipBookConfiguration = FlipBookConfiguration(),
        turnController: FlipBookTurnController? = nil,
        restorationState: FlipBookRestorationState? = nil,
        accessibilityIdentifier: String = "FlipBookReader",
        onTurnCompleted: ((FlipBookTurnEvent) -> Void)? = nil,
        onTurnCancelled: ((FlipBookTurnEvent) -> Void)? = nil,
        onRestorationStateChange: ((FlipBookRestorationState) -> Void)? = nil,
        onStateRestored: ((FlipBookRestorationState) -> Void)? = nil,
        @ViewBuilder content: @escaping (ID, FlipBookPane) -> Content
    ) {
        self.pages = pages
        _selection = selection
        self.configuration = configuration
        self.turnController = turnController
        self.restorationState = restorationState
        self.accessibilityIdentifier = accessibilityIdentifier
        self.onTurnCompleted = onTurnCompleted
        self.onTurnCancelled = onTurnCancelled
        self.onRestorationStateChange = onRestorationStateChange
        self.onStateRestored = onStateRestored
        self.content = content
    }

    public func makeCoordinator() -> FlipBookReaderCoordinator<ID, Content> {
        FlipBookReaderCoordinator()
    }

    public func makeUIViewController(context: Context) -> FlipBookContainerViewController {
        let container = FlipBookContainerViewController()
        container.view.accessibilityIdentifier = accessibilityIdentifier
        context.coordinator.configure(container: container, parent: self)
        return container
    }

    public func updateUIViewController(_ container: FlipBookContainerViewController, context: Context) {
        context.coordinator.configure(container: container, parent: self)
    }

}
