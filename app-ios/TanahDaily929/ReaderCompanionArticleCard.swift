import SwiftUI
import TanahFeatureState

/// Shared companion-pane article summary. The card intentionally remains a
/// summary rather than a navigation placeholder until the article-detail
/// surface and HTML-rendering boundary are designed.
struct ReaderCompanionArticleCard: View {
    let article: GetStarterOperation.StarterArticle
    let authors: [ReaderAuthor]

    private var author: ReaderAuthor? {
        authors.first { $0.id == article.authorId }
    }

    var body: some View {
        VStack(alignment: .trailing, spacing: 5) {
            Text(article.name)
                .font(.headline)
                .multilineTextAlignment(.trailing)
                .foregroundStyle(HomeColors.primaryText)
            if let author {
                Text(author.name)
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(HomeColors.blue)
            }
            if let abstract = article.abstract, !abstract.isEmpty {
                Text(abstract)
                    .font(.subheadline)
                    .lineSpacing(5)
                    .multilineTextAlignment(.trailing)
                    .foregroundStyle(HomeColors.primaryText.opacity(0.72))
                    .lineLimit(4)
            }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
        .padding(12)
        .background(HomeColors.background)
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .accessibilityIdentifier("ReaderCompanionArticle")
    }
}
