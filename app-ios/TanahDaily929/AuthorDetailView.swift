import SwiftUI
import TanahFeatureState

struct AuthorDetailView: View {
    let authorID: Int
    let authorName: String?
    @ObservedObject var viewModel: ShellViewModel

    var body: some View {
        let snapshot = viewModel.starterSnapshot
        let author = snapshot?.authors.first { $0.id == authorID }
        let articles = AuthorArticlesPresentation.articles(in: snapshot, authorID: authorID)
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 12) {
                if let author {
                    AuthorProfileRow(author: author)
                } else if let authorName {
                    Text(authorName)
                        .font(AppTypography.font(.title2, weight: .bold))
                }
                if articles.isEmpty {
                    Text("אין מאמרים זמינים כרגע למחבר זה")
                        .foregroundStyle(HomeColors.primaryText.opacity(0.72))
                } else {
                    ForEach(articles, id: \.id) { article in
                        ReaderCompanionArticleCard(article: article, viewModel: viewModel)
                    }
                }
            }
            .frame(maxWidth: 760)
            .padding(22)
            .frame(maxWidth: .infinity)
        }
        .environment(\.layoutDirection, .rightToLeft)
        .accessibilityIdentifier("AuthorArticles")
    }
}
