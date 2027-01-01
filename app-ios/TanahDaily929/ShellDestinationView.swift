import SwiftUI
import TanahFeatureState
import TanahPlatform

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

struct CalendarPDFExportButton: View {
    let request: LearningCalendarPDFRequest?
    @Environment(\.openURL) private var openURL
    @State private var pending: LearningCalendarPDFRequest?
    @State private var failure: Failure?
    #if DEBUG
    @State private var testOpenedURL = ""
    private let testManifest = ProcessInfo.processInfo.environment["TANAH_UI_TEST_CALENDAR_PDF_MANIFEST"]
    #endif

    var body: some View {
        VStack(spacing: 0) {
            Button {
                pending = request
            } label: {
                Label("הורדת PDF", systemImage: "arrow.down.to.line")
                    .frame(minHeight: 44)
            }
            .disabled(request == nil || pending != nil)
            .accessibilityLabel("הורדת לוח הלימוד כ-PDF")
            .accessibilityIdentifier("CalendarDownloadPdf")
            if request == nil {
                Text("ייצוא PDF זמין למחזור הנוכחי ולמחזור הבא החל משנה לפני תחילתו")
                    .font(AppTypography.font(.caption))
                    .accessibilityIdentifier("CalendarPdfUnavailable")
            }
            #if DEBUG
            if !testOpenedURL.isEmpty {
                Text(testOpenedURL)
                    .accessibilityIdentifier("CalendarPdfOpenedURL")
            }
            #endif
        }
        .accessibilityElement(children: .contain)
        .task(id: pending) {
            guard let pending else { return }
            await export(pending)
            self.pending = nil
        }
        .alert(
            "הורדת PDF", isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil } }),
            presenting: failure
        ) { failure in
            if let fallback = failure.fallback {
                Button("פתיחה באתר") { handOff(fallback) }
            }
            Button("סגירה", role: .cancel) {}
        } message: { failure in
            Text(failure.message)
        }
    }

    private func export(_ request: LearningCalendarPDFRequest) async {
        let configuration = LayeredAppConfiguration()
        let result = await request.resolve(assetsBase: configuration.assetsBaseURL(), load: loadManifest)
        guard !Task.isCancelled else { return }
        let fallback = request.fallbackURL(website: configuration.websiteURL())
        switch result {
        case .published(let url): handOff(url)
        case .unavailable:
            failure = Failure(message: "קובץ ה-PDF לתקופה זו טרם פורסם", fallback: fallback)
        case .loadFailed:
            failure = Failure(message: "לא ניתן לבדוק את זמינות קובץ ה-PDF כרגע", fallback: fallback)
        }
    }

    private func loadManifest(_ request: URLRequest) async throws -> (Data, URLResponse) {
        #if DEBUG
        if let testManifest {
            guard !testManifest.isEmpty, let url = request.url,
                let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)
            else { throw URLError(.notConnectedToInternet) }
            return (Data(testManifest.utf8), response)
        }
        #endif
        return try await URLSession.shared.data(for: request)
    }

    private func handOff(_ url: URL) {
        #if DEBUG
        if testManifest != nil {
            testOpenedURL = url.absoluteString
            return
        }
        #endif
        openURL(url) { accepted in
            if !accepted { failure = Failure(message: "לא ניתן לפתוח את הקובץ", fallback: nil) }
        }
    }

    private struct Failure {
        let message: String
        let fallback: URL?
    }
}
