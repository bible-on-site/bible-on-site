import SwiftUI

struct ContentView: View {
    var body: some View {
        VStack(spacing: 12) {
            Text("תנ\"ך על הפרק")
                .font(.title)
                .accessibilityIdentifier("home.title")
            Text("Native iOS development scaffold")
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .accessibilityIdentifier("home.scaffoldStatus")
        }
        .padding()
    }
}
