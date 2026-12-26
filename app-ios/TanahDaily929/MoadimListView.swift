import SwiftUI
import TanahFeatureState

struct MoadimListView: View {
    @ObservedObject var viewModel: ShellViewModel
    @State private var isRefreshing = false
    @State private var refreshFailed = false

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .trailing, spacing: 12) {
                if viewModel.moadimCatalog.moadim.isEmpty {
                    emptyContent
                } else {
                    ForEach(viewModel.moadimCatalog.moadim, id: \.id) { unit in
                        unitRow(unit)
                    }
                }
            }
            .padding(.horizontal, 22)
            .padding(.vertical, 20)
            .frame(maxWidth: 760)
            .frame(maxWidth: .infinity)
        }
        .background(HomeColors.background)
        .environment(\.layoutDirection, .rightToLeft)
        .accessibilityIdentifier("MoadimList")
        .refreshable {
            await refresh()
        }
    }

    private var emptyContent: some View {
        VStack(spacing: 12) {
            if isRefreshing {
                ProgressView("טוען את רשימת המועדים...")
            } else {
                Text(refreshFailed ? "טעינת רשימת המועדים נכשלה" : "אין מועדים זמינים בקטלוג")
                    .font(AppTypography.font(.headline))
                    .multilineTextAlignment(.center)
                    .foregroundStyle(HomeColors.primaryText)
                Button("נסה שוב") {
                    Task { await refresh() }
                }
                .buttonStyle(.borderedProminent)
                .accessibilityIdentifier("MoadimListRetry")
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 44)
    }

    private func unitRow(_ unit: MoedUnit) -> some View {
        Button {
            viewModel.activate(route: .moedReader(ReaderTarget(unitID: unit.id)))
        } label: {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(unit.name)
                        .font(AppTypography.font(.headline))
                        .foregroundStyle(HomeColors.primaryText)
                    MoedDateLabel(unit: unit)
                }
                Spacer(minLength: 0)
                Image(systemName: "chevron.forward")
                    .foregroundStyle(HomeColors.blue)
                    .accessibilityHidden(true)
            }
            .multilineTextAlignment(.leading)
            .padding(16)
            .background(HomeColors.cardSurface, in: RoundedRectangle(cornerRadius: 18))
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("MoadimUnit-\(unit.id)")
    }

    private func refresh() async {
        guard !isRefreshing else { return }
        isRefreshing = true
        let outcome = await viewModel.services.moadimService.refresh()
        refreshFailed = outcome == .failed
        isRefreshing = false
    }
}

struct MoedDateLabel: View {
    let unit: MoedUnit

    var body: some View {
        let labels = [unit.hebrewMonth, unit.dateLabel].compactMap { $0 }.filter { !$0.isEmpty }
        if !labels.isEmpty {
            Text(labels.joined(separator: " - "))
                .font(AppTypography.font(.subheadline))
                .foregroundStyle(HomeColors.primaryText.opacity(0.72))
        }
    }
}
