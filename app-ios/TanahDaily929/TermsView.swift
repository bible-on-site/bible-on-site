import SwiftUI
import TanahFeatureState

struct TermsView: View {
    var body: some View {
        StaticInfoScreen {
            Text(StaticInfoContent.termsTitle)
                .font(.title2.bold())
                .accessibilityAddTraits(.isHeader)
            ForEach(StaticInfoContent.termsSections) { section in
                VStack(alignment: .leading, spacing: 12) {
                    Text(section.title)
                        .font(.headline)
                        .accessibilityAddTraits(.isHeader)
                    ForEach(section.blocks.indices, id: \.self) { index in
                        blockView(section.blocks[index])
                    }
                }
                .staticInfoCard()
            }
        }
    }

    @ViewBuilder
    private func blockView(_ block: StaticInfoContent.TermsBlock) -> some View {
        switch block {
        case .heading(let title):
            Text(title)
                .font(.subheadline.bold())
                .accessibilityAddTraits(.isHeader)
        case .paragraph(let text):
            Text(text)
                .lineSpacing(3)
        case .external(let action):
            StaticInfoExternalButton(action: action)
        }
    }
}
