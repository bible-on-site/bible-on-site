import SwiftUI
import TanahFeatureState
import UIKit

final class TanahDaily929AppDelegate: NSObject, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        AppTypography.configureUIKitAppearance()
        DailyPerekNotificationCenterBridge.shared.install()
        return true
    }
}

@main
struct TanahDaily929App: App {
    @UIApplicationDelegateAdaptor(TanahDaily929AppDelegate.self) private var appDelegate

    var body: some Scene {
        WindowGroup {
            // The Hebrew interface stays RTL on English-locale devices.
            ContentView()
                .environment(\.layoutDirection, .rightToLeft)
                .environment(\.font, AppTypography.font(.body))
        }
    }
}
