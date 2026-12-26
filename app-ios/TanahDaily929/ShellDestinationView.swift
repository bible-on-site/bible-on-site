import SwiftUI
import TanahFeatureState

struct ShellDestinationView: View {
    let route: ShellRoute
    @ObservedObject var viewModel: ShellViewModel

    var body: some View {
        Group {
            if let target = route.readerTarget, let readerKind = route.readerKind {
                ReaderFlipBookView(target: target, readerKind: readerKind, viewModel: viewModel)
            } else if route == .preferences {
                PreferencesView(viewModel: viewModel)
            } else if route == .bookmarks {
                BookmarksView(viewModel: viewModel)
            } else if route == .search {
                SearchView(viewModel: viewModel)
            } else if route == .calendar {
                LearningCalendarView(viewModel: viewModel)
            } else if route == .contact {
                ContactView()
            } else if route == .donations {
                DonationsView(viewModel: viewModel)
            } else if route == .terms {
                TermsView()
            } else if route == .parashaList {
                ParashaListView(viewModel: viewModel)
            } else if route == .masora {
                MasoraListView(viewModel: viewModel)
            } else if route == .moadim {
                MoadimListView(viewModel: viewModel)
            } else if route == .authors {
                AuthorsListView(viewModel: viewModel)
            } else if case .authorDetail(let authorID, let authorName) = route {
                AuthorDetailView(authorID: authorID, authorName: authorName, viewModel: viewModel)
            } else if case .articleDetail(let articleID, let perekID, let searchPhrase) = route {
                ArticleDetailView(
                    articleID: articleID,
                    perekID: perekID,
                    searchPhrase: searchPhrase,
                    viewModel: viewModel
                )
            } else {
                scaffold
            }
        }
        .background(HomeColors.background.ignoresSafeArea())
    }

    private var scaffold: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                VStack(alignment: .leading, spacing: 8) {
                    Text("יעד ניווט זמני")
                        .font(AppTypography.font(.headline))
                        .foregroundStyle(HomeColors.blue)
                    Text("הניווט, השחזור והנתיב כבר פעילים. תוכן המסך ייושם בפרוסת ההמשך.")
                        .font(AppTypography.font(.body))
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
}
