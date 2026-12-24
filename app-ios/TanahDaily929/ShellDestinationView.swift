import SwiftUI
import TanahFeatureState

struct ShellDestinationView: View {
    let route: ShellRoute
    @ObservedObject var viewModel: ShellViewModel
    @State private var readerSource: String?

    var body: some View {
        VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    if let target = route.readerTarget {
                        readerProof(target)
                    }
                    VStack(alignment: .leading, spacing: 8) {
                        Text("יעד ניווט זמני")
                            .font(.headline)
                            .foregroundStyle(HomeColors.blue)
                        Text("הניווט, השחזור והנתיב כבר פעילים. תוכן המסך ייושם בפרוסת ההמשך.")
                            .font(.body)
                            .foregroundStyle(HomeColors.primaryText.opacity(0.78))
                    }
                    .padding(18)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(HomeColors.cardSurface)
                    .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
                    .accessibilityIdentifier("Phase2ScaffoldMarker")
                }
                .padding(22)
                .frame(maxWidth: 680)
                .frame(maxWidth: .infinity)
            }
            .background(HomeColors.background)
        }
        .background(HomeColors.background.ignoresSafeArea())
        .task(id: route) {
            await loadReaderProof()
        }
    }

    private func readerProof(_ target: AppLinkTarget) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(readerSource ?? "פרק \(target.perekID)")
                .font(.title3.weight(.bold))
                .foregroundStyle(HomeColors.primaryText)
            if let articleID = target.articleID {
                Text("מאמר \(articleID)")
                    .foregroundStyle(HomeColors.primaryText.opacity(0.75))
            }
            if let pasuk = target.pasukNumber {
                Text("פסוק \(pasuk)")
                    .foregroundStyle(HomeColors.primaryText.opacity(0.75))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityIdentifier("ReaderRouteProof")
    }

    private func loadReaderProof() async {
        guard let target = route.readerTarget else {
            readerSource = nil
            return
        }
        do {
            let catalog = try await viewModel.services.catalogService.loadCatalog(
                todayDateNumber: viewModel.services.hebrewClock.todayDateNumber()
            )
            readerSource = catalog.perek(target.perekID)?.source
        } catch {
            readerSource = nil
        }
    }
}
