import SwiftUI
import TanahFeatureState
import UIKit

struct ArticleDetailView: View {
    let articleID: Int
    let perekID: Int?
    let searchPhrase: String?
    @ObservedObject var viewModel: ShellViewModel
    @State private var result: ArticleDetailLoadResult?
    @State private var loadAttempt = 0
    @State private var isSharePresented = false
    @Environment(\.openURL) private var openURL
    @ScaledMetric(relativeTo: .body) private var bodyFontSize = 17.0

    private var presentation: ArticleDetailPresentation {
        let article: ArticleByIdOperation.ArticleDetail?
        switch result {
        case .loaded(let detail), .unavailable(let detail?): article = detail
        case .unavailable(nil), nil: article = nil
        }
        return ArticleDetailPresentation(
            articleID: articleID,
            snapshot: viewModel.starterSnapshot,
            article: article
        )
    }

    var body: some View {
        let detail = presentation
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                status
                Spacer(minLength: 0)
                if let url = shareURL(detail) {
                    shareButton(detail: detail, url: url)
                }
            }
            .padding(.horizontal, 20)
            if detail.title != nil {
                if let authorID = detail.authorID {
                    Button(detail.author?.name ?? "מאמרי המחבר") {
                        viewModel.activate(route: .authorDetail(authorID: authorID, authorName: detail.author?.name))
                    }
                    .frame(minHeight: 44)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 24)
                    .accessibilityIdentifier("ArticleDetailAuthor")
                }
                ArticleHTMLView(
                    detail: detail,
                    fontSize: bodyFontSize * viewModel.preferencesSnapshot.fontFactor
                        * viewModel.preferencesSnapshot.articleFontPercent / 100,
                    searchPhrase: searchPhrase,
                    onContentLink: openContentLink
                )
            } else {
                Spacer()
            }
        }
        .environment(\.layoutDirection, .rightToLeft)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("ArticleDetail")
        .task(id: loadAttempt) {
            let loaded = await viewModel.services.articleDetailLoader.load(articleID: articleID)
            if !Task.isCancelled { result = loaded }
        }
    }

    @ViewBuilder
    private var status: some View {
        switch result {
        case nil:
            ProgressView("טוען את המאמר...")
                .padding(.vertical, 12)
                .accessibilityIdentifier("ArticleDetailLoading")
        case .unavailable:
            VStack(alignment: .leading, spacing: 3) {
                Text("הטקסט המלא אינו זמין כרגע")
                    .font(AppTypography.font(.subheadline))
                    .accessibilityIdentifier("ArticleDetailLoadFailure")
                Button("נסה שוב") {
                    result = nil
                    loadAttempt += 1
                }
                .font(AppTypography.font(.subheadline, weight: .semibold))
                .accessibilityIdentifier("ArticleDetailRetry")
            }
            .padding(.vertical, 8)
        case .loaded:
            EmptyView()
        }
    }

    private func shareButton(detail: ArticleDetailPresentation, url: URL) -> some View {
        Button {
            isSharePresented = true
        } label: {
            Image(systemName: "square.and.arrow.up")
                .frame(minWidth: 44, minHeight: 44)
        }
        .accessibilityLabel("שתף מאמר")
        .accessibilityIdentifier("ArticleDetailShare")
        .sheet(isPresented: $isSharePresented) {
            let text = [detail.title, detail.author?.name].compactMap { $0 }.joined(separator: " - ")
            ArticleShareSheet(text: text, url: url)
        }
    }

    private func shareURL(_ detail: ArticleDetailPresentation) -> URL? {
        guard let perekID = detail.perekID ?? perekID else { return nil }
        return URL(string: "https://תנך.co.il/929/\(perekID)/\(articleID)")
    }

    private func openContentLink(_ url: URL) {
        switch DeepLinkParser.classifyContentLink(url.absoluteString) {
        case .perek:
            viewModel.handleOpenURL(url)
        case .pediaEntry(_, let url), .sitePage(let url), .external(let url):
            if ["https", "http", "mailto", "tel"].contains(url.scheme?.lowercased() ?? "") {
                openURL(url)
            }
        case .ignored:
            break
        }
    }
}

private struct ArticleShareSheet: UIViewControllerRepresentable {
    let text: String
    let url: URL

    func makeUIViewController(context: Context) -> UIActivityViewController {
        let controller = UIActivityViewController(activityItems: [text, url], applicationActivities: nil)
        controller.setValue("שתף מאמר", forKey: "subject")
        return controller
    }

    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}
