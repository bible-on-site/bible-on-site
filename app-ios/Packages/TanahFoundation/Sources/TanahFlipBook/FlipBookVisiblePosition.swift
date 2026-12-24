import UIKit

enum FlipBookVisiblePosition {
    static func logicalIndex(
        in viewControllers: [UIViewController],
        usesSpreadLeaves: Bool,
        indexByID: [AnyHashable: Int]
    ) -> Int? {
        if usesSpreadLeaves {
            for controller in viewControllers {
                if let hosted = controller as? FlipBookHostingController,
                    hosted.pane == .primary,
                    let index = index(of: hosted, indexByID: indexByID)
                {
                    return index
                }
            }
            return nil
        }
        return viewControllers.compactMap { index(of: $0, indexByID: indexByID) }.first
    }

    private static func index(
        of viewController: UIViewController,
        indexByID: [AnyHashable: Int]
    ) -> Int? {
        guard let hosted = viewController as? FlipBookHostingController else {
            return nil
        }
        return indexByID[hosted.pageID]
    }
}
