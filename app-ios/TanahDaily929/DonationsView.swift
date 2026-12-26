import SwiftUI
import TanahFeatureState

struct DonationsView: View {
    @ObservedObject var viewModel: ShellViewModel

    var body: some View {
        StaticInfoScreen {
            VStack(spacing: 20) {
                Text(StaticInfoContent.donationsIntroduction)
                    .lineSpacing(4)
                    .accessibilityIdentifier("DonationsIntroduction")
                VStack(spacing: 0) {
                    Button {
                        viewModel.activate(route: .contact)
                    } label: {
                        Text(StaticInfoContent.donationsContactTitle)
                            .underline()
                            .frame(minHeight: 44)
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(HomeColors.blue)
                    .accessibilityIdentifier("DonationsContact")
                    Text(StaticInfoContent.donationsContactContext)
                        .foregroundStyle(HomeColors.primaryText.opacity(0.78))
                }
                Text(StaticInfoContent.donationsThanks)
                    .font(AppTypography.font(.headline))
                    .foregroundStyle(HomeColors.blue)
            }
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            .staticInfoCard()
        }
    }
}
