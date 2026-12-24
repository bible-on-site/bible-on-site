import SwiftUI
import TanahFeatureState

struct ContentView: View {
    @StateObject private var viewModel = ShellViewModel.production()
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        Group {
            if viewModel.startupComplete {
                ShellNavigationController(
                    model: viewModel,
                    rootContent: AnyView(HomeView(viewModel: viewModel))
                )
                .ignoresSafeArea(.keyboard)
            } else {
                StartupLoadingView()
            }
        }
        .onAppear {
            viewModel.start()
        }
        .onOpenURL { url in
            viewModel.handleOpenURL(url)
        }
        .onChange(of: scenePhase) { phase in
            viewModel.scenePhaseDidChange(isActive: phase == .active)
        }
    }
}

struct StartupLoadingView: View {
    var body: some View {
        ZStack {
            HomeColors.blue.ignoresSafeArea()
            VStack(spacing: 18) {
                Image(systemName: "book")
                    .font(.system(size: 54, weight: .semibold))
                    .foregroundStyle(Color.white)
                    .frame(width: 96, height: 96)
                    .background(Color.white.opacity(0.14))
                    .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
                    .rotationEffect(.degrees(-8))
                    .accessibilityHidden(true)
                Text("תנ\"ך על הפרק")
                    .font(.system(size: 30, weight: .bold))
                    .foregroundStyle(Color.white)
                Text("לימוד יומי")
                    .font(.system(size: 17))
                    .foregroundStyle(Color.white.opacity(0.82))
                Text("מתחבר לפרק...")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(Color.white)
                    .padding(.top, 12)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("מתחבר לפרק")
    }
}
