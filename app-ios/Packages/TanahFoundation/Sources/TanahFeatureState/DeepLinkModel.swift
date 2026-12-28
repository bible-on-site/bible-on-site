import Foundation

/// Native reader target encoded by `/929/{perekId}[/{articleId}]`. Pasuk
/// anchors are one-based and are deliberately dropped on article routes.
public struct AppLinkTarget: Codable, Equatable, Sendable {
    public let perekID: Int
    public let articleID: Int?
    public let pasukNumber: Int?

    public init(perekID: Int, articleID: Int? = nil, pasukNumber: Int? = nil) {
        self.perekID = perekID
        self.articleID = articleID
        self.pasukNumber = pasukNumber
    }
}

public enum ContentLink: Equatable, Sendable {
    case perek(AppLinkTarget)
    case pediaEntry(slug: String, browserURL: URL)
    case sitePage(URL)
    case external(URL)
    case ignored
}

/// Pure deep-link grammar shared by cold links, runtime handoff and future
/// rendered-content links.
public enum DeepLinkParser {
    public static let siteHosts = ["xn--febl3a.co.il", "xn--febl3a.com"]
    private static let siteBase = URL(string: "https://xn--febl3a.co.il")!

    public static func parseAppLink(_ url: URL) -> AppLinkTarget? {
        let path = url.path.split(separator: "/").map(String.init)
        let segments: [String]
        switch url.scheme?.lowercased() {
        case "tanah929" where url.host == "929":
            segments = ["929"] + path
        case "http", "https":
            guard let host = normalizedHost(url.host), siteHosts.contains(host) else {
                return nil
            }
            segments = path
        default:
            return nil
        }
        guard segments.count >= 2,
            segments[0] == "929",
            let perekID = Int(segments[1]),
            (1...929).contains(perekID)
        else {
            return nil
        }

        var articleID: Int?
        if segments.count > 2,
            let parsedArticleID = Int(segments[2]),
            parsedArticleID > 0
        {
            articleID = parsedArticleID
        }
        return AppLinkTarget(
            perekID: perekID,
            articleID: articleID,
            pasukNumber: articleID == nil ? parsePasukNumber(url) : nil
        )
    }

    public static func parsePasukNumber(_ url: URL) -> Int? {
        if let components = URLComponents(url: url, resolvingAgainstBaseURL: false) {
            for item in components.queryItems ?? [] where item.name == "pasuk" {
                if let value = item.value.flatMap(Int.init), value > 0 {
                    return value
                }
            }
        }
        guard let fragment = url.fragment,
            fragment.hasPrefix("pasuk-"),
            let value = Int(fragment.dropFirst("pasuk-".count)),
            value > 0
        else {
            return nil
        }
        return value
    }

    public static func resolveSiteURL(_ href: String?) -> URL? {
        guard let trimmed = href?.trimmingCharacters(in: .whitespacesAndNewlines),
            !trimmed.isEmpty
        else {
            return nil
        }
        let url: URL?
        if trimmed.hasPrefix("/") && !trimmed.hasPrefix("//") {
            url = URL(string: trimmed, relativeTo: siteBase)?.absoluteURL
        } else {
            url = URL(string: trimmed)
        }
        guard let url,
            let scheme = url.scheme?.lowercased(),
            scheme == "http" || scheme == "https",
            let host = normalizedHost(url.host)
        else {
            return nil
        }
        return siteHosts.contains(host) ? url : nil
    }

    public static func classifyContentLink(_ href: String?) -> ContentLink {
        if let siteURL = resolveSiteURL(href) {
            if let target = parseAppLink(siteURL) {
                return .perek(target)
            }
            let segments = siteURL.path.split(separator: "/", omittingEmptySubsequences: true).map(String.init)
            if segments.count == 2,
                segments[0] == "pedia",
                !segments[1].isEmpty
            {
                return .pediaEntry(slug: segments[1], browserURL: siteURL)
            }
            return .sitePage(siteURL)
        }
        guard let trimmed = href?.trimmingCharacters(in: .whitespacesAndNewlines),
            let url = URL(string: trimmed),
            url.scheme != nil,
            !trimmed.hasPrefix("#"),
            !trimmed.hasPrefix("/")
        else {
            return .ignored
        }
        return .external(url)
    }

    private static func normalizedHost(_ host: String?) -> String? {
        guard var host = host?.lowercased() else {
            return nil
        }
        if host.hasPrefix("www.") {
            host.removeFirst(4)
        }
        // Foundation preserves Unicode IDN input on some platforms while the
        // site contract is specified in punycode. The two public Hebrew hosts
        // are fixed, so normalize them explicitly rather than depending on a
        // platform-specific IDNA implementation.
        switch host {
        case "תנך.co.il":
            host = "xn--febl3a.co.il"
        case "תנך.com":
            host = "xn--febl3a.com"
        default:
            break
        }
        return host
    }
}
