namespace BibleOnSite.Models;

/// <summary>
/// Represents an article/perush on a perek.
/// </summary>
public class Article
{
    public int Id { get; set; }
    public required string Abstract { get; set; }
    public string? ArticleContent { get; set; }
    public int AuthorId { get; set; }
    public int PerekId { get; set; }
    public int? Priority { get; set; }

    /// <summary>Server article-row revision; null on legacy API responses.</summary>
    public int? Revision { get; set; }

    public string Name { get; set; } = string.Empty;

    /// <summary>
    /// Bounded plain-text opening of the article body, loaded for list cards.
    /// Null when the listing source has no preview data.
    /// </summary>
    public string? OpeningPreview { get; set; }

    /// <summary>
    /// Plain-text match context for a remote content-search hit. Null in the
    /// ordinary browse listing, where <see cref="OpeningPreview"/> renders instead.
    /// </summary>
    public string? SearchExcerpt { get; set; }

    /// <summary>Preview text shown on an author article-list card.</summary>
    public string ListPreview =>
        string.IsNullOrWhiteSpace(SearchExcerpt) ? OpeningPreview ?? string.Empty : SearchExcerpt!;

    /// <summary>
    /// The author of this article (populated from API).
    /// </summary>
    public Author? Author { get; set; }

    /// <summary>
    /// The display name of the perek this article belongs to (e.g., "דברי הימים א יג").
    /// Populated when needed (e.g., when showing articles by author).
    /// </summary>
    public string? PerekDisplayName { get; set; }

    /// <summary>
    /// Persisted canonical reading metric for the whole article (issue #2607).
    /// Null when the API/server has no metric row — badges render nothing.
    /// </summary>
    public ReadingMetric? ReadingMetric { get; set; }

    /// <summary>
    /// Ordered readable-block progress units over the article body (issue
    /// #2607) — the word-position axis the detail reader maps scroll onto.
    /// Empty when the API has no block rows.
    /// </summary>
    public IReadOnlyList<ReadingProgressUnit> ProgressUnits { get; set; } = [];

    /// <summary>
    /// Whether the API verified this article's verse-level coverage (issue
    /// #2189). Only then is <see cref="CoveringSources"/> authoritative —
    /// the לקריאה נוספת recommendation match (#3752) gates on it.
    /// </summary>
    public bool CoverageVerified { get; set; }

    /// <summary>
    /// The article's verified covering sources — canonical perek+pasuk
    /// coordinates its content discusses beyond (and inside) its primary
    /// perek. Empty when unmapped or when the starter payload predates the
    /// field.
    /// </summary>
    public IReadOnlyList<ArticleCoveringSource> CoveringSources { get; set; } = [];

    /// <summary>
    /// "זמן קריאה משוער: X" badge text measured over the whole article body —
    /// never the abstract alone (issue #2607). Null when there is nothing to
    /// show (unknown or verified-empty metric).
    /// </summary>
    public string? ReadingTimeBadge =>
        Helpers.ReadingTimeFormatter.FormatReadingTimeLabel(ReadingMetric?.EstimatedSeconds);

    /// <summary>
    /// Extracts plain text from the HTML abstract.
    /// </summary>
    public string ShortAbstract
    {
        get
        {
            if (string.IsNullOrEmpty(Abstract))
            {
                return string.Empty;
            }

            var text = Abstract;

            // Try to find H1 content
            var h1Start = text.IndexOf("<H1>", StringComparison.OrdinalIgnoreCase);
            var h1End = text.IndexOf("</H1>", StringComparison.OrdinalIgnoreCase);

            if (h1Start >= 0 && h1End > h1Start)
            {
                text = text.Substring(h1Start + 4, h1End - h1Start - 4);
            }

            // Remove remaining HTML tags
            text = System.Text.RegularExpressions.Regex.Replace(text, "<[^>]+>", string.Empty);

            return text.Trim();
        }
    }

    /// <summary>
    /// Creates a mock/placeholder article for loading states.
    /// </summary>
    public static Article CreateMock()
    {
        return new Article
        {
            Id = -1,
            Abstract = "בטעינה",
            ArticleContent = "מתחבר לפרק...",
            AuthorId = Author.SystemId,
            PerekId = -1,
            Priority = 1
        };
    }
}

/// <summary>
/// One canonical {perekId, pasuk} coordinate an article covers
/// (tanah_article_covering_source, #2189). Meaningful only when the owning
/// article's <see cref="Article.CoverageVerified"/> is true.
/// </summary>
public record ArticleCoveringSource(int PerekId, int Pasuk);
