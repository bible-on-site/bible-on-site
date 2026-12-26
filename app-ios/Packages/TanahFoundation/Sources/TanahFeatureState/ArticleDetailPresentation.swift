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

    public static func isSameDocumentFragment(_ url: URL, documentURL: URL = baseURL) -> Bool {
        guard var components = URLComponents(url: url, resolvingAgainstBaseURL: true), components.fragment != nil
        else { return false }
        components.fragment = nil
        return components.url == documentURL
    }

    public static func linkDestination(_ url: URL, documentURL: URL) -> URL? {
        guard url.isFileURL else { return url }
        guard var components = URLComponents(url: url, resolvingAgainstBaseURL: true),
            let document = URLComponents(url: documentURL, resolvingAgainstBaseURL: true)
        else { return nil }
        let directory = document.percentEncodedPath
        if components.percentEncodedPath.hasPrefix(directory) {
            components.percentEncodedPath = "/" + components.percentEncodedPath.dropFirst(directory.count)
        }
        var destination = URLComponents(url: baseURL, resolvingAgainstBaseURL: false)
        destination?.percentEncodedPath = components.percentEncodedPath
        destination?.percentEncodedQuery = components.percentEncodedQuery
        destination?.percentEncodedFragment = components.percentEncodedFragment
        return destination?.url
    }

    public static func render(detail: ArticleDetailPresentation, fontSize: Double) -> String {
        let title = Self.escape(detail.title ?? "")
        let time = detail.readingTime.map { "<p class='badge'>\(Self.escape($0))</p>" } ?? ""
        let lead = detail.abstract.map { "<div class='lead'>\($0)</div>" } ?? ""
        return """
            <!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1">
            <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';
                font-src file:;
                img-src https://bible-on-site-assets.s3.il-central-1.amazonaws.com;
                base-uri https://xn--febl3a.co.il; form-action 'none'">
            <style>
            @font-face { font-family: 'Al Heperek UI'; src: url('AlHeperekUI-Regular.ttf'); font-weight: 400; }
            @font-face { font-family: 'Al Heperek UI'; src: url('AlHeperekUI-SemiBold.ttf'); font-weight: 600; }
            @font-face { font-family: 'Al Heperek UI'; src: url('AlHeperekUI-Bold.ttf'); font-weight: 700; }
            :root {
                color-scheme: light dark;
                font-size: \(fontSize)px;
                font-family: 'Al Heperek UI', 'AlHeperekUI', sans-serif;
            }
            body {
                max-width: 760px; margin: auto; padding: 16px 24px 32px; line-height: 1.65; overflow-wrap: anywhere;
            }
            body * { font-family: inherit !important; }
            h1 { line-height: 1.25; margin: 0 0 .4em; font-size: 1.65em; }
            a { color: LinkText; }
            .badge { font-size: .85em; }
            .lead { font-size: 1.1em; font-weight: 600; white-space: pre-line; }
            #article-content { text-align: justify; }
            img, video, table { max-width: 100%; }
            mark { background: #ffdc73; color: #241900; }
            </style></head><body><header><h1>\(title)</h1>\(time)\(lead)</header>
            <article id="article-content">\(detail.bodyHTML ?? "")</article></body></html>
            """
    }

    private static func escape(_ text: String) -> String {
        text.replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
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
