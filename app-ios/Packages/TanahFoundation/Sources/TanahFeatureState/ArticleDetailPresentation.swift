import Foundation

public struct ArticleDetailPresentation: Equatable, Sendable {
    public let article: ArticleByIdOperation.ArticleDetail?
    public let cachedArticle: GetStarterOperation.StarterArticle?
    public let authors: [ReaderAuthor]

    public init(
        articleID: Int,
        snapshot: GetStarterOperation.StarterSnapshot?,
        article: ArticleByIdOperation.ArticleDetail? = nil
    ) {
        self.article = article
        cachedArticle = snapshot?.articles.first { $0.id == articleID }
        authors = snapshot?.authors ?? []
    }

    public var title: String? { article?.name ?? cachedArticle?.name }
    public var abstract: String? { article?.abstract ?? cachedArticle?.abstract }
    public var perekID: Int? { article?.perekId ?? cachedArticle?.perekId }
    public var authorID: Int? { article?.authorId ?? cachedArticle?.authorId }
    public var author: ReaderAuthor? { authors.first { $0.id == authorID } }
    public var bodyHTML: String? { article?.articleContent }
    public var readingTime: String? {
        ArticleReadingTime.label(metric: article?.readingMetric ?? cachedArticle?.readingMetric)
    }
}

public enum ArticleHTMLDocument {
    public static let baseURL = URL(string: "https://xn--febl3a.co.il/")!

    public static func isSameDocumentFragment(_ url: URL) -> Bool {
        guard var components = URLComponents(url: url, resolvingAgainstBaseURL: true), components.fragment != nil
        else { return false }
        components.fragment = nil
        return components.url == baseURL
    }
}

public enum ArticleReadingTime {
    public static func label(metric: ReaderReadingMetric?) -> String? {
        guard let seconds = metric?.estimatedSeconds, seconds > 0 else { return nil }
        let minutes = (seconds - 1) / 60 + 1
        let duration = seconds < 60 ? "פחות מדקה" : (minutes == 1 ? "דקה" : "\(minutes) דקות")
        return "זמן קריאה משוער: \(duration)"
    }
}

public enum ArticleDetailLoadResult: Equatable, Sendable {
    case loaded(ArticleByIdOperation.ArticleDetail)
    case unavailable(ArticleByIdOperation.ArticleDetail?)
}

public struct ArticleDetailLoader: Sendable {
    public typealias Fetch = @Sendable (ArticleByIdOperation) async throws -> ArticleByIdOperation.ResponseData

    private let fetch: Fetch

    public init(fetch: @escaping Fetch) {
        self.fetch = fetch
    }

    public func load(articleID: Int) async -> ArticleDetailLoadResult {
        do {
            let article = try await fetch(ArticleByIdOperation(id: articleID)).articleById
            guard let article, article.id == articleID else { return .unavailable(nil) }
            guard article.articleContent?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false else {
                return .unavailable(article)
            }
            return .loaded(article)
        } catch {
            return .unavailable(nil)
        }
    }
}

public enum AuthorArticlesPresentation {
    public static func authors(
        in snapshot: GetStarterOperation.StarterSnapshot?,
        matching query: String
    ) -> [ReaderAuthor] {
        let needle = query.trimmingCharacters(in: .whitespacesAndNewlines)
        return (snapshot?.authors ?? []).filter {
            needle.isEmpty || $0.name.localizedStandardContains(needle)
                || $0.details.localizedStandardContains(needle)
        }
    }

    public static func articles(
        in snapshot: GetStarterOperation.StarterSnapshot?,
        authorID: Int
    ) -> [GetStarterOperation.StarterArticle] {
        (snapshot?.articles ?? []).filter { $0.authorId == authorID }.sorted {
            if $0.priority != $1.priority { return $0.priority < $1.priority }
            let order = $0.name.localizedStandardCompare($1.name)
            return order == .orderedSame ? $0.id < $1.id : order == .orderedAscending
        }
    }
}
