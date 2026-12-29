import Foundation

/// Firebase/GA4 parameter values used by the app's screen catalog. Boolean
/// preference values deliberately have no representation here: analytics carry
/// public content identity only, never user settings or entered text.
public enum AnalyticsParameterValue: Equatable, Sendable {
    case string(String)
    case integer(Int)
}

/// One logical manual `screen_view` descriptor.
///
/// `screenClass` is the canonical public website pathname for destinations the
/// website shares, or the stable app screen family when no safe canonical path
/// exists. `screenType` always preserves that app family independently, so GA4
/// can group both by path and by the reader/page implementation family.
///
/// Parameters are limited to public content identity such as perek, article,
/// author, and reading-division IDs/labels. Callers must never place search
/// phrases, preference values, or user-generated content in this dictionary.
public struct AnalyticsScreen: Equatable, Sendable {
    public let name: String
    public let screenClass: String
    public let screenType: String
    public let parameters: [String: AnalyticsParameterValue]

    public init(
        name: String,
        screenClass: String,
        screenType: String,
        parameters: [String: AnalyticsParameterValue] = [:]
    ) {
        self.name = AnalyticsScreens.clampedToGA4Limit(name)
        self.screenClass = screenClass.utf16.count <= AnalyticsScreens.maxValueLength ? screenClass : screenType
        self.screenType = screenType
        self.parameters = parameters
    }
}

/// Stable app screen-family names preserved in the `screen_type` parameter.
/// Names that existed in the legacy app intentionally keep their legacy
/// spellings so Android, iOS, and historical reports remain comparable.
public enum AnalyticsScreenFamily: String, Equatable, Sendable {
    case homePage = "HomePage"
    case homeSearchPage = "HomeSearchPage"
    case homeIndexPage = "HomeIndexPage"
    case learningCalendarPage = "LearningCalendarPage"
    case parashaListPage = "ParashaListPage"
    case masoraListPage = "MasoraListPage"
    case moadimListPage = "MoadimListPage"
    case tanahpediaPage = "TanahpediaPage"
    case tanahpediaEntityTypePage = "TanahpediaEntityTypePage"
    case tanahpediaEntryPage = "TanahpediaEntryPage"
    case authorsPage = "AuthorsPage"
    case articlesPage = "ArticlesPage"
    case articleDetailPage = "ArticleDetailPage"
    case readerArticles = "ReaderArticles"
    case perekPage = "PerekPage"
    case parashaPage = "ParashaPage"
    case masoraPage = "MasoraPage"
    case moedPage = "MoedPage"
    case dailyBulletinPage = "DailyBulletinPage"
    case contactPage = "ContactPage"
    case donationsPage = "DonationsPage"
    case termsPage = "TosPage"
    case preferencesPage = "PreferencesPage"
    case displayPreferencesPage = "DisplayPreferencesPage"
    case perekPreferencesPage = "PerekPreferencesPage"
    case recitationPreferencesPage = "RecitationPreferencesPage"
    case soundPreferencesPage = "SoundPreferencesPage"
    case extensionPacksPage = "ExtensionPacksPage"
    case supportPreferencesPage = "SupportPreferencesPage"
    case bookmarksPage = "BookmarksPage"
    case loadingPage = "LoadingPage"
}

/// Browsing scope reported by an articles catalogue or an in-reader articles
/// panel. A list visit is never an article-detail or perek-detail row.
public enum AnalyticsArticlesListScope: String, Equatable, Sendable {
    case all
    case perek
    case author
    case parasha
    case masora
    case moed
}

/// Canonical screen naming and website-path mapping (#4421). The path builder
/// follows the website's public URL contract: no host, query, fragment, or
/// private navigation state, with JavaScript `encodeURIComponent` semantics
/// for non-ASCII slugs.
public enum AnalyticsScreens {
    /// GA4's event-parameter value limit. JavaScript, .NET, and the Android
    /// runtime count UTF-16 code units, so Swift does the same rather than
    /// counting grapheme clusters and diverging on pointed Hebrew text.
    public static let maxValueLength = 100

    /// Clamps public labels with the same UTF-16 100-unit boundary used by
    /// the website, .NET, and Android runtimes. This intentionally counts the
    /// same units even when a combining Hebrew mark forms one grapheme with
    /// its base letter.
    public static func clampedToGA4Limit(_ value: String) -> String {
        guard value.utf16.count > maxValueLength else {
            return value
        }
        // Swift strings cannot carry a dangling surrogate when the UTF-16
        // budget ends inside a non-BMP scalar; decoding uses the standard
        // replacement scalar while preserving the same UTF-16 unit budget.
        return String(decoding: Array(value.utf16.prefix(maxValueLength)), as: UTF16.self)
    }
}
