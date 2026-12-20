import SwiftUI

@main
struct TanahDaily929App: App {
    var body: some Scene {
        WindowGroup {
            // The Hebrew interface stays RTL on English-locale devices.
            ContentView()
                .environment(\.layoutDirection, .rightToLeft)
        }
    }
}
