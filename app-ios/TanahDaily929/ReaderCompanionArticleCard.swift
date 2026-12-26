import SwiftUI
import TanahFeatureState

private struct OpenReaderArticleKey: EnvironmentKey {
    static let defaultValue: ((ShellRoute) -> Void)? = nil
}

extension EnvironmentValues {
    var openReaderArticle: ((ShellRoute) -> Void)? {
        get { self[OpenReaderArticleKey.self] }
        set { self[OpenReaderArticleKey.self] = newValue }
    }
}

struct ReaderCompanionArticleCard: View {
    let article: GetStarterOperation.StarterArticle
    @ObservedObject var viewModel: ShellViewModel
    @Environment(\.openReaderArticle) private var openReaderArticle

    private var author: ReaderAuthor? {
        viewModel.starterSnapshot?.authors.first { $0.id == article.authorId }
    }

    private var abstractPreview: String? {
        let preview = ArticlePreviewProjection.previewText(abstract: article.abstract)
        return preview.isEmpty ? nil : preview
    }

    var body: some View {
        Button {
            let route = ShellRoute.articleDetail(articleID: article.id, perekID: article.perekId, searchPhrase: nil)
            if let openReaderArticle {
                openReaderArticle(route)
            } else {
                viewModel.activate(route: route)
            }
        } label: {
            summary
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("ReaderCompanionArticle")
    }

    private var summary: some View {
        VStack(alignment: .trailing, spacing: 5) {
            Text(article.name)
                .font(AppTypography.font(.headline))
                .multilineTextAlignment(.trailing)
                .foregroundStyle(HomeColors.primaryText)
            if let author {
                Text(author.name)
                    .font(AppTypography.font(.subheadline, weight: .semibold))
                    .foregroundStyle(HomeColors.blue)
            }
            if let readingTime = ArticleReadingTime.label(metric: article.readingMetric) {
                Text(readingTime)
                    .font(AppTypography.font(.caption))
                    .foregroundStyle(HomeColors.primaryText.opacity(0.72))
            }
            if let abstractPreview {
                Text(abstractPreview)
                    .font(AppTypography.font(.subheadline))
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
    }
}
