import SwiftUI
import TanahFeatureState

struct AuthorsListView: View {
    @ObservedObject var viewModel: ShellViewModel
    @State private var query = ""

    var body: some View {
        let authors = AuthorArticlesPresentation.authors(in: viewModel.starterSnapshot, matching: query)
        VStack {
            searchField
            ScrollView {
                LazyVStack(spacing: 12) {
                    ForEach(authors, id: \.id) { author in
                        Button {
                            viewModel.activate(route: .authorDetail(authorID: author.id, authorName: author.name))
                        } label: {
                            AuthorProfileRow(author: author)
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("AuthorRow-\(author.id)")
                    }
                    if authors.isEmpty {
                        Text(query.isEmpty ? "אין רבנים זמינים כרגע" : "לא נמצאו רבנים")
                            .foregroundStyle(HomeColors.primaryText.opacity(0.72))
                            .padding(16)
                    }
                }
                .padding(.horizontal, 22)
                .padding(.bottom, 20)
            }
            .accessibilityIdentifier("AuthorsList")
            .refreshable {
                _ = await viewModel.services.starterService.refresh()
            }
        }
        .frame(maxWidth: 760)
        .frame(maxWidth: .infinity)
        .environment(\.layoutDirection, .rightToLeft)
    }

    private var searchField: some View {
        HStack(spacing: 10) {
            Image(systemName: "magnifyingglass")
                .accessibilityHidden(true)
            TextField("חיפוש רבנים...", text: $query)
                .accessibilityIdentifier("AuthorsSearchInput")
            if !query.isEmpty {
                Button {
                    query = ""
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .frame(minWidth: 44, minHeight: 44)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("ניקוי חיפוש")
            }
        }
        .padding(.horizontal, 12)
        .frame(minHeight: 44)
        .background(HomeColors.searchSurface, in: RoundedRectangle(cornerRadius: 12))
        .padding(.horizontal, 22)
        .padding(.vertical, 8)
    }
}

struct AuthorProfileRow: View {
    let author: ReaderAuthor

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            AsyncImage(url: portraitURL) { image in
                image.resizable().scaledToFill()
            } placeholder: {
                Image(systemName: "person.crop.circle")
                    .font(.title)
                    .foregroundStyle(HomeColors.blue)
            }
            .frame(width: 56, height: 56)
            .clipShape(Circle())
            .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 5) {
                Text(author.name)
                    .font(AppTypography.font(.headline))
                if !author.details.isEmpty {
                    Text(author.details)
                        .font(AppTypography.font(.subheadline))
                }
                Text("\(author.articlesCount) מאמרים")
                    .font(AppTypography.font(.caption, weight: .semibold))
                    .foregroundStyle(HomeColors.blue)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .multilineTextAlignment(.leading)
        .foregroundStyle(HomeColors.primaryText)
        .padding(16)
        .background(HomeColors.cardSurface, in: RoundedRectangle(cornerRadius: 16))
    }

    private var portraitURL: URL? {
        URL(string: "https://bible-on-site-assets.s3.il-central-1.amazonaws.com/authors/high-res/\(author.id).jpg")
    }
}
