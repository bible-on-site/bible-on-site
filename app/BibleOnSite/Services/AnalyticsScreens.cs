using Microsoft.Maui.Controls;

namespace BibleOnSite.Services;

/// <summary>
/// One logical GA screen_view: a readable name, the public web path when
/// available, the app screen family and public content parameters.
/// </summary>
public sealed record AnalyticsScreen(
    string Name,
    string Class,
    IReadOnlyDictionary<string, object>? Parameters = null,
    string? ScreenType = null);

/// <summary>
/// The browsing scope an articles catalogue or in-reader articles panel
/// reports — a list visit is never an article row (#3378).
/// </summary>
public enum ArticlesListScope { All, Perek, Author, Parasha, Masora, Moed }

/// <summary>
/// Logical GA screen naming (#2119) plus content-aware descriptors (#3378).
/// Firebase's automatic screen tracking is disabled in both platform
/// manifests because it only ever saw the host container — MainActivity on
/// Android, MAUI Shell renderer classes (ShellSectionRootRenderer,
/// ShellFlyoutRenderer) on iOS — never logical pages. Shell navigation
/// instead reports the page's descriptor through this mapper, and
/// self-reporting pages keep full ownership of their events.
/// </summary>
internal static class AnalyticsScreens
{
    /// <summary>
    /// GA4 caps event-parameter values (screen_name included) at 100
    /// characters and silently truncates beyond it. Clamp eagerly so a long
    /// Hebrew label lands identically on Android and iOS — the {kind}/{id}
    /// prefix preserves the stable key when the tail is cut.
    /// </summary>
    internal const int MaxValueLength = 100;

    /// <summary>
    /// The manual screen_view descriptor for a Shell-presented page, or null
    /// when the page must not produce a Shell-level event — either because it
    /// reports its own screen through <see cref="IAnalyticsScreenName"/>
    /// (the readers emit their unit-scoped events from lifecycle and carousel
    /// swipes, which a Shell event would double-count) or because it is a
    /// transient container that is not a user-facing screen (LoadingPage).
    /// </summary>
    internal static AnalyticsScreen? ScreenFor(Page? page) => page switch
    {
        null => null,
        IAnalyticsScreenName named => named.AnalyticsScreen,
        _ => ForPage(page.GetType().Name),
    };

    /// <summary>
    /// Emits a resolved descriptor's single screen_view through the app's
    /// analytics service — the one lookup self-reporting pages share.
    /// </summary>
    internal static void Report(AnalyticsScreen screen)
    {
        var analytics = Application.Current?.Handler?.MauiContext?.Services.GetService<IAnalyticsService>();
        if (analytics is not null)
        {
            var parameters = screen.Parameters is null
                ? new Dictionary<string, object>()
                : new Dictionary<string, object>(screen.Parameters);
            parameters["screen_type"] = screen.ScreenType ?? screen.Class;
            analytics.SetScreen(screen.Name, screen.Class, parameters);
        }
    }

    internal static AnalyticsScreen ForPage(string screenType) => screenType switch
    {
        "HomePage" => Create("Home", screenType, "/"),
        "HomeSearchPage" => Create("HomeSearch", screenType, "/search"),
        "AuthorsPage" => Create(screenType, screenType, "/929/authors"),
        "ParashaListPage" => Create(screenType, screenType, SegmentPath("", "פרשה")),
        "MoadimListPage" => Create(screenType, screenType, SegmentPath("", "מועדים")),
        "TanahpediaPage" => Create(screenType, screenType, "/pedia"),
        "LearningCalendarPage" => Create(screenType, screenType, SegmentPath("", "לוח")),
        "DailyBulletinPage" => Create(screenType, screenType, "/dailyBulletin"),
        "ContactPage" => Create(screenType, screenType, "/contact"),
        "DonationsPage" => Create(screenType, screenType, "/donation"),
        "TosPage" => Create(screenType, screenType, "/tos"),
        _ => Create(screenType, screenType),
    };

    // — Reading units ————————————————————————————————————————————————————

    internal static AnalyticsScreen ForPerek(int perekId, string? perekSource) =>
        Create(LabelOrDefault(perekSource, $"AlHaperek/{perekId}"), "PerekPage", PerekPath(perekId),
            Params(("perek_id", perekId), ("perek_source", perekSource)));

    /// פרשה על הפרק reader: the stable parasha unit id plus its public title.
    internal static AnalyticsScreen ForParasha(int unitId, string? parashaName, string? slug) =>
        Create(ContentName($"ParashaAlHaperek/{unitId}", parashaName), "ParashaPage",
            unitId > 0 ? SegmentPath("/%D7%A4%D7%A8%D7%A9%D7%94", slug, rawSlug: true) : null,
            Params(("parasha_id", unitId), ("parasha_name", parashaName)));

    /// מסורה על הפרק reader: the stable masora unit id plus its heading.
    internal static AnalyticsScreen ForMasora(int unitId, string? unitName) =>
        Create(ContentName($"Masora/{unitId}", unitName), "MasoraPage",
            unitId > 0 ? FormattableString.Invariant($"/%D7%9E%D7%A1%D7%95%D7%A8%D7%94/{unitId}") : null,
            Params(("masora_unit_id", unitId), ("masora_unit_name", unitName)));

    /// מועדים על הפרק reader: the stable moed id plus its public name.
    internal static AnalyticsScreen ForMoed(int moedId, string? moedName, string? slug) =>
        Create(ContentName($"Moed/{moedId}", moedName), "MoedPage",
            moedId > 0 ? SegmentPath("/%D7%9E%D7%95%D7%A2%D7%93%D7%99%D7%9D", slug, rawSlug: true) : null,
            Params(("moed_id", moedId), ("moed_name", moedName)));

    /// <summary>
    /// Article detail: the public article title and stable id, plus the
    /// perek context the article belongs to when known (#3378).
    /// </summary>
    internal static AnalyticsScreen ForArticle(int articleId, string? articleTitle,
        int? perekId, string? perekSource) =>
        Create(LabelOrDefault(articleTitle, articleId > 0 ? $"Article/{articleId}" : "ArticleDetailPage"),
            "ArticleDetailPage",
            articleId > 0 && PerekPath(perekId) is { } perekPath
                ? FormattableString.Invariant($"{perekPath}/{articleId}") : null,
            Params(("article_id", articleId), ("article_title", articleTitle),
                ("perek_id", perekId is > 0 ? perekId.Value : null), ("perek_source", perekSource)));

    internal static AnalyticsScreen ForPediaEntry(string? uniqueName, string? title) =>
        Create(LabelOrDefault(title, "TanahpediaEntryPage"), "TanahpediaEntryPage",
            SegmentPath("/pedia", uniqueName));

    internal static AnalyticsScreen ForPediaCategory(string? categoryKey)
    {
        var slug = categoryKey switch
        {
            "PERSON" => "אישים",
            "PLACE" => "מקומות",
            "EVENT" => "אירועים",
            "WAR" => "מלחמות",
            "ANIMAL" => "בעלי-חיים",
            "OBJECT" => "חפצים",
            "TEMPLE_TOOL" => "כלי-מקדש",
            "PLANT" => "צמחים",
            "ASTRONOMICAL_OBJECT" => "גרמי-שמיים",
            "SAYING" => "אמרות",
            "SEFER" => "ספרים",
            "TANAH_SEFER" => "ספרי-תנך",
            "PROPHECY" => "נבואות",
            "NATION" => "עמים",
            "PROPHET" => "נביאים",
            "KING" => "מלכים",
            "TANAH_COMMENTATOR" => "מפרשי-התנך",
            "BEHEMA" => "בהמות",
            "CHAYA" => "חיות",
            "OF" => "עופות",
            "SHERETZ" => "שרצים",
            "TAHOR" => "טהורים",
            "TAMEH" => "טמאים",
            _ => null,
        };
        return Create("TanahpediaEntityTypePage", "TanahpediaEntityTypePage",
            SegmentPath("/pedia", slug));
    }

    /// <summary>
    /// Articles catalogue/list descriptor. The page family stays fixed —
    /// "ArticlesPage" for the standalone catalogue, "ReaderArticles" for the
    /// in-reader panel — while list_scope plus the scope's own id/label
    /// parameters name the browsing context: a perek-scoped list, an author
    /// feed, a division-scoped panel, or an explicitly global catalogue.
    /// </summary>
    internal static AnalyticsScreen ForArticlesList(string screenType,
        ArticlesListScope scope, int scopeId, string? scopeLabel)
    {
        var scopeName = ScopeName(scope);
        var parameters = new Dictionary<string, object> { ["list_scope"] = scopeName };
        if (ScopeParams(scope) is { } sp && scopeId > 0)
        {
            parameters[sp.IdParam] = scopeId;
            if (!string.IsNullOrWhiteSpace(scopeLabel))
            {
                parameters[sp.LabelParam] = Clamp(scopeLabel);
            }
        }
        var name = scope is ArticlesListScope.All || scopeId <= 0
            ? $"Articles/{scopeName}"
            : ContentName($"Articles/{scopeName}/{scopeId}", scopeLabel);
        var path = screenType == "ArticlesPage" && scope == ArticlesListScope.Author && scopeId > 0
            ? SegmentPath("/929/authors", scopeLabel?.Replace("\"", "").Replace("'", "").Replace("׳", "").Trim())
            : null;
        return Create(name, screenType, path, parameters);
    }

    // — Internals ————————————————————————————————————————————————————————

    private static AnalyticsScreen Create(string name, string screenType, string? path = null,
        IReadOnlyDictionary<string, object>? parameters = null) =>
        new(Clamp(name), path is { Length: <= MaxValueLength } ? path : screenType, parameters, screenType);

    private static string? PerekPath(int? perekId) =>
        perekId is >= 1 and <= 929 ? FormattableString.Invariant($"/929/{perekId}") : null;

    private static string? SegmentPath(string root, string? slug, bool rawSlug = false)
    {
        if (string.IsNullOrWhiteSpace(slug) || slug is "." or ".." || slug.Any(char.IsControl)
            || rawSlug && slug.IndexOfAny(['/', '\\', '?', '#', '%']) >= 0)
        {
            return null;
        }

        // Web encodeURIComponent leaves these punctuation characters unescaped.
        var encoded = Uri.EscapeDataString(slug).Replace("%21", "!").Replace("%27", "'")
            .Replace("%28", "(").Replace("%29", ")").Replace("%2A", "*");
        return $"{root}/{encoded}";
    }

    private static string LabelOrDefault(string? label, string fallback) =>
        string.IsNullOrWhiteSpace(label) ? fallback : label;

    /// <summary>"{idPrefix} {label}" when a readable label exists, else the bare prefix.</summary>
    private static string ContentName(string idPrefix, string? label) =>
        string.IsNullOrWhiteSpace(label) ? idPrefix : $"{idPrefix} {label}";

    private static string Clamp(string value) =>
        value.Length <= MaxValueLength ? value : value[..MaxValueLength];

    /// <summary>Drops unset entries; clamps strings to the GA4 value limit.</summary>
    private static IReadOnlyDictionary<string, object> Params(
        params (string Key, object? Value)[] entries)
    {
        var parameters = new Dictionary<string, object>();
        foreach (var (key, value) in entries)
        {
            if (value is null || value is string s && string.IsNullOrWhiteSpace(s))
            {
                continue;
            }
            parameters[key] = value is string text ? Clamp(text) : value;
        }
        return parameters;
    }

    private static string ScopeName(ArticlesListScope scope) => scope switch
    {
        ArticlesListScope.Perek => "perek",
        ArticlesListScope.Author => "author",
        ArticlesListScope.Parasha => "parasha",
        ArticlesListScope.Masora => "masora",
        ArticlesListScope.Moed => "moed",
        _ => "all",
    };

    /// <summary>The scope's own id/label parameter names — null for the
    /// global list, which has no scope entity to identify.</summary>
    private static (string IdParam, string LabelParam)? ScopeParams(ArticlesListScope scope) => scope switch
    {
        ArticlesListScope.Perek => ("perek_id", "perek_source"),
        ArticlesListScope.Author => ("author_id", "author_name"),
        ArticlesListScope.Parasha => ("parasha_id", "parasha_name"),
        ArticlesListScope.Masora => ("masora_unit_id", "masora_unit_name"),
        ArticlesListScope.Moed => ("moed_id", "moed_name"),
        _ => null,
    };
}

/// <summary>
/// A page that controls its own analytics screen identity. Implementations
/// return a logical screen descriptor (e.g. ArticlesPage → its perek/author
/// scope) or null to suppress the Shell-level screen_view — for pages that
/// emit their own screen_view through page lifecycle (the readers,
/// ArticleDetailPage) or that should never appear in reports (LoadingPage).
/// Public because XAML-generated page classes are public.
/// </summary>
public interface IAnalyticsScreenName
{
    AnalyticsScreen? AnalyticsScreen { get; }
}

internal sealed class ShellScreenVisit
{
    private Page? _reportedHome;

    internal AnalyticsScreen? ScreenFor(Page? page)
    {
        if (page is null || ReferenceEquals(page, _reportedHome))
        {
            return null;
        }

        var screen = AnalyticsScreens.ScreenFor(page);
        _reportedHome = screen?.Class == "/" ? page : null;
        return screen;
    }
}

internal sealed class AnalyticsVisit<TKey> where TKey : notnull
{
    private bool _visible;
    private long _generation;
    private TKey? _key;
    private bool _reported;

    internal long Begin()
    {
        _visible = true;
        _reported = false;
        return ++_generation;
    }

    internal void End() => _visible = false;

    internal bool IsCurrent(long generation) => _visible && generation == _generation;

    internal void Report(TKey key, Func<AnalyticsScreen?> describe)
    {
        if (!_visible || _reported && EqualityComparer<TKey>.Default.Equals(_key!, key))
        {
            return;
        }

        if (describe() is { } screen)
        {
            _reported = true;
            _key = key;
            AnalyticsScreens.Report(screen);
        }
    }
}
