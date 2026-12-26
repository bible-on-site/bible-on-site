import SwiftUI
import TanahFeatureState

struct ContactView: View {
    var body: some View {
        StaticInfoScreen {
            ForEach(StaticInfoContent.contactChannels) { channel in
                VStack(alignment: .leading, spacing: 10) {
                    Text(channel.title)
                        .font(AppTypography.font(.headline))
                        .accessibilityAddTraits(.isHeader)
                    ForEach(channel.messages, id: \.self) { message in
                        Text(message)
                    }
                    StaticInfoExternalButton(action: channel.action)
                }
                .staticInfoCard()
            }
        }
    }
}

struct StaticInfoScreen<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                content
            }
            .multilineTextAlignment(.leading)
            .foregroundStyle(HomeColors.primaryText)
            .padding(20)
            .frame(maxWidth: 760)
            .frame(maxWidth: .infinity)
        }
        .environment(\.layoutDirection, .rightToLeft)
    }
}

struct StaticInfoExternalButton: View {
    let action: StaticInfoContent.ExternalAction
    @Environment(\.openURL) private var openURL
    @State private var failedToOpen = false

    var body: some View {
        Button {
            openURL(action.url) { accepted in
                if !accepted {
                    failedToOpen = true
                }
            }
        } label: {
            Text(action.title)
                .underline()
                .frame(minHeight: 44, alignment: .leading)
        }
        .buttonStyle(.plain)
        .foregroundStyle(HomeColors.blue)
        .accessibilityIdentifier(action.id)
        .alert("שגיאה", isPresented: $failedToOpen) {
            Button("אישור", role: .cancel) {}
        } message: {
            Text(action.failureMessage)
        }
    }
}

extension View {
    func staticInfoCard() -> some View {
        padding(18)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(HomeColors.cardSurface, in: RoundedRectangle(cornerRadius: 20))
            .overlay(RoundedRectangle(cornerRadius: 20).strokeBorder(HomeColors.border).allowsHitTesting(false))
    }
}
