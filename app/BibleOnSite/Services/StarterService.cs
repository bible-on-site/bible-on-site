using System.Text.Json;
using BibleOnSite.Models;
using GraphQL.Client.Http;
using BibleOnSite.Helpers;

namespace BibleOnSite.Services;

/// <summary>
/// Service for loading initial app data (authors, articles, perek article counters).
/// Supports offline mode: caches API responses locally and loads from cache when offline.
/// </summary>
public class StarterService : BaseGraphQLService
{
    private static readonly Lazy<StarterService> _instance = new(() => new StarterService());

    /// <summary>
    /// Singleton instance of the StarterService.
    /// </summary>
    public static StarterService Instance => _instance.Value;

    private const string CacheFileName = "starter_cache.json";

    private readonly IFileSystem _fileSystem;
    private readonly ArticleContentCacheService _articleContentCache;

    private StarterService()
    {
        _fileSystem = FileSystem.Current;
        _articleContentCache = ArticleContentCacheService.Instance;
        _scheduleService = PerekScheduleService.Instance;
    }

    public StarterService(GraphQLHttpClient client, IFileSystem fileSystem)
        : this(client, fileSystem, PerekScheduleService.Instance) { }

    public StarterService(GraphQLHttpClient client, IFileSystem fileSystem,
        PerekScheduleService scheduleService)
        : this(client, fileSystem, scheduleService, ArticleContentCacheService.Instance) { }

    internal StarterService(GraphQLHttpClient client, IFileSystem fileSystem,
        PerekScheduleService scheduleService, ArticleContentCacheService articleContentCache) : base(client)
    {
        _fileSystem = fileSystem;
        _articleContentCache = articleContentCache;
        _scheduleService = scheduleService;
    }

    private readonly PerekScheduleService _scheduleService;
    private readonly object _refreshGate = new();
    private Task<Exception?>? _refreshInFlight;

    /// <summary>
    /// List of all authors loaded from the API.
    /// </summary>
    public List<Author> Authors { get; private set; } = [];

    /// <summary>
    /// List of all articles loaded from the API.
    /// </summary>
    public List<Article> Articles { get; private set; } = [];

    /// <summary>
    /// Revision starter currently expects for one article, or null when the
    /// article is absent or the pre-rollout API did not provide revisions.
    /// </summary>
    internal int? GetArticleRevision(int articleId) =>
        Articles.FirstOrDefault(article => article.Id == articleId)?.Revision;

    /// <summary>
    /// Array of article counts per perek (index 0 = perek 1, etc.)
    /// Initialized to 929 zeros, populated after LoadAsync.
    /// </summary>
    public List<int> PerekArticlesCounters { get; private set; } = Enumerable.Repeat(0, 929).ToList();

    /// <summary>
    /// Indicates whether starter data has been successfully loaded (from API or cache).
    /// </summary>
    public bool IsLoaded { get; private set; }

    /// <summary>
    /// True when data was loaded from local cache rather than from the API.
    /// </summary>
    public bool IsFromCache { get; private set; }

    private readonly object _starterDataChangedGate = new();
    private EventHandler? _starterDataChanged;

    /// <summary>
    /// Raised whenever a complete starter snapshot replaces the in-memory
    /// authors/articles/counters. Subscribers must marshal to the UI thread.
    /// </summary>
    public event EventHandler? StarterDataChanged
    {
        add
        {
            lock (_starterDataChangedGate)
            {
                _starterDataChanged += value;
            }
        }
        remove
        {
            lock (_starterDataChangedGate)
            {
                _starterDataChanged -= value;
            }
        }
    }

    private const string GetStarterRevisionQuery = """
        query GetStarterRevision {
            starterRevision
        }
        """;

    private const string GetStarterQuery = """
        query GetStarter {
            starter {
                revision
                authors {
                    id
                    articlesCount
                    details
                    name
                }
                articles {
                    id
                    perekId
                    authorId
                    abstract
                    name
                    priority
                    revision
                    coverageVerified
                    coveringSources {
                        perekId
                        pasuk
                    }
                    readingMetric {
                        wordCount
                        estimatedSeconds
                        wordsPerMinute
                        calcVersion
                        sourceHash
                    }
                }
                perekArticlesCounters
                articleHebrewDateOverrides {
                    articleId
                    hebrewMonth
                    hebrewDay
                }
                perekIllustrations {
                    id
                    perekId
                    sortOrder
                    altText
                    caption
                    captionMarkdown
                    description
                    credit
                    variants {
                        role
                        format
                        width
                        height
                        s3Key
                        bytes
                    }
                }
            }
        }
        """;

    /// <summary>
    /// Loads starter data from the API with a 5-second timeout.
    /// </summary>
    public async Task LoadAsync()
    {
        if (IsLoaded)
        {
            return;
        }

        var refreshError = await RefreshSharedAsync();
        if (refreshError != null)
        {
            throw refreshError;
        }
    }

    /// <summary>
    /// Loads starter data from the API with a 5-second timeout.
    /// </summary>
    public async Task LoadAsync(bool forceReload)
    {
        if (IsLoaded && !forceReload)
        {
            return;
        }

        var refreshError = await RefreshSharedAsync();
        if (refreshError != null)
        {
            throw refreshError;
        }
    }

    /// <summary>
    /// Fetches starter data from the API and caches the result locally.
    /// </summary>
    private async Task LoadFromApiAsync()
    {
        var response = await QueryWithTimeoutAsync<StarterResponse>(
            GetStarterQuery,
            TimeSpan.FromSeconds(5),
            "GetStarter");

        if (response?.Starter == null)
        {
            throw new InvalidOperationException("Starter response was empty");
        }

        ApplyResponse(response);
        IsFromCache = false;
        IsLoaded = true;
        NotifyStarterDataChanged();

        // Finish persisting before reporting a completed load, so immediate offline
        // restarts can use the response and tests can observe the durable result.
        await SaveCacheAsync(response);
        await TryCleanupArticleContentCacheAsync(response);
    }

    private async Task TryCleanupArticleContentCacheAsync(StarterResponse response)
    {
        try
        {
            var starterRevisions = response.Starter.Articles.ToDictionary(article => article.Id, article => article.Revision);
            await _articleContentCache.RemoveStaleAsync(starterRevisions);
        }
        #pragma warning disable S2221 // Content-cache cleanup is an optimization; starter loading must survive a cache-store failure.
        catch (Exception ex) //NOSONAR — content-cache cleanup failure must not fail starter loading.
        {
            #pragma warning restore S2221
            Console.Error.WriteLine($"Article content cache cleanup failed: {ex.Message}");
        }
    }

    /// <summary>
    /// Applies a StarterResponse to the in-memory state (authors, articles, counters).
    /// </summary>
    private void ApplyResponse(StarterResponse response)
    {
        var authorsById = new Dictionary<int, Author>();

        Authors = response.Starter.Authors
            .Select(a =>
            {
                var author = new Author
                {
                    Id = a.Id,
                    ArticlesCount = a.ArticlesCount,
                    Details = a.Details,
                    Name = a.Name
                };
                authorsById[a.Id] = author;
                return author;
            })
            .OrderBy(a => a.Name)
            .ToList();

        Articles = response.Starter.Articles
            .Select(a =>
            {
                authorsById.TryGetValue(a.AuthorId, out var author);
                return new Article
                {
                    Id = a.Id,
                    PerekId = a.PerekId,
                    AuthorId = a.AuthorId,
                    Abstract = a.Abstract ?? string.Empty,
                    Name = a.Name,
                    Priority = a.Priority,
                    Revision = a.Revision,
                    ReadingMetric = a.ReadingMetric?.ToModel(),
                    CoverageVerified = a.CoverageVerified,
                    CoveringSources = (a.CoveringSources ?? [])
                        .Select(s => new ArticleCoveringSource(s.PerekId, s.Pasuk))
                        .ToList(),
                    Author = author
                };
            })
            .ToList();

        PerekArticlesCounters = response.Starter.PerekArticlesCounters.ToList();
        _starterRevision = response.Starter.Revision;

        // Recurring Hebrew-date overrides (#3098): keyed by month*100+day so a
        // daily-perek view resolves its assigned article from cached data with
        // no network call. Null on caches written before the field existed.
        _hebrewDateOverrideArticleIds = (response.Starter.ArticleHebrewDateOverrides ?? [])
            .ToDictionary(o => o.HebrewMonth * 100 + o.HebrewDay, o => o.ArticleId);

        _perekIllustrationsSnapshotPresent = response.Starter.PerekIllustrations != null;
        _perekIllustrations = (response.Starter.PerekIllustrations ?? [])
            .Select(data => data.ToModel())
            .Where(image => image.DisplayVariant != null)
            .GroupBy(image => image.PerekId)
            .ToDictionary(
                group => group.Key,
                group => (IReadOnlyList<PerekIllustration>)group
                    .OrderBy(image => image.SortOrder)
                    .ThenBy(image => image.Id)
                    .ToList());
    }

    /// <summary>Active editorial illustrations for one perek in editorial order; empty before starter data exists.</summary>
    public IReadOnlyList<PerekIllustration> GetPerekIllustrations(int perekId) =>
        IsLoaded && _perekIllustrations.TryGetValue(perekId, out var illustrations)
            ? illustrations
            : [];

    /// <summary>month*100+day -> articleId assignments from the starter payload (#3098).</summary>
    private Dictionary<int, int> _hebrewDateOverrideArticleIds = new();
    private Dictionary<int, IReadOnlyList<PerekIllustration>> _perekIllustrations = new();
    private bool _perekIllustrationsSnapshotPresent;
    private string? _starterRevision;

    /// <summary>
    /// Gets articles for a specific author from cached data.
    /// </summary>
    public List<Article> GetArticlesByAuthorId(int authorId)
    {
        return Articles
            .Where(a => a.AuthorId == authorId)
            .OrderBy(a => a.Priority)
            .ToList();
    }

    /// <summary>
    /// Gets articles for a specific perek from cached data.
    /// </summary>
    public List<Article> GetArticlesByPerekId(int perekId)
    {
        return Articles
            .Where(a => a.PerekId == perekId)
            .OrderBy(a => a.Priority)
            .ToList();
    }

    /// <summary>
    /// Articles for the daily reading surface (#3098). When the viewed perek
    /// is the resolved daily perek of a Hebrew date carrying an assignment,
    /// that article alone replaces the ordinary per-perek list — even when
    /// its primary perek_id is unrelated. Two date contexts apply: today
    /// (always active — the daily surface stays overridden on any entry path)
    /// and the optional calendar-selected date the reader was opened for
    /// (YYYYMMDD). Everywhere else falls back to the unchanged per-perek list.
    /// </summary>
    public List<Article> GetDailyArticles(int perekId) => GetDailyArticles(perekId, null);

    /// <inheritdoc cref="GetDailyArticles(int)"/>
    public List<Article> GetDailyArticles(int perekId, int? selectedDateNum)
    {
        if (DailyOverrideArticleId(perekId, selectedDateNum) is int articleId)
        {
            return Articles.Where(a => a.Id == articleId).Take(1).ToList();
        }
        return GetArticlesByPerekId(perekId);
    }

    /// <summary>
    /// לקריאה נוספת (#3752): articles from OTHER perakim whose verified
    /// covering sources map a pasuk of the viewed perek — the secondary
    /// recommendations below the perek's own list. Independent of the daily
    /// override (#3098): an assigned article still replaces the primary list
    /// while this one keeps reflecting coverage. Articles already deduped by
    /// the one-row-per-article snapshot; a perek with no matches gets [].
    /// </summary>
    public List<Article> GetFurtherReadingArticles(int perekId)
    {
        return Articles
            .Where(a => a.CoverageVerified
                && a.PerekId != perekId
                && a.CoveringSources.Any(s => s.PerekId == perekId))
            .OrderBy(a => a.Priority)
            .ToList();
    }

    /// <summary>
    /// Article-count badge for the daily surface (#3098): 1 when a Hebrew-date
    /// override governs the viewed perek, otherwise the startup counter.
    /// </summary>
    public int GetDailyPerekArticlesCount(int perekId) =>
        GetDailyPerekArticlesCount(perekId, null);

    /// <inheritdoc cref="GetDailyPerekArticlesCount(int)"/>
    public int GetDailyPerekArticlesCount(int perekId, int? selectedDateNum) =>
        DailyOverrideArticleId(perekId, selectedDateNum) is not null
            ? 1
            : GetPerekArticlesCount(perekId);

    /// <summary>
    /// The assigned article for the viewed perek when it is the resolved
    /// daily perek of an assigned Hebrew date, else null.
    /// </summary>
    private int? DailyOverrideArticleId(int perekId, int? selectedDateNum)
    {
        if (!IsLoaded || !_scheduleService.IsLoaded)
        {
            return null;
        }
        // The calendar-selected context first — it is the explicit daily date
        // the reader was opened for; today stays an active context too so any
        // visit to today's daily perek keeps the override.
        foreach (var dateNum in ActiveDailyDateNums(selectedDateNum))
        {
            var (year, month, day) = HebrewDateHelper.NumberToHebrewDate(dateNum);
            if (_scheduleService.ResolveDay(year, month, day).PerekId != perekId)
            {
                continue;
            }
            if (_hebrewDateOverrideArticleIds.TryGetValue(month * 100 + day, out var articleId))
            {
                return articleId;
            }
        }
        return null;
    }

    private static IEnumerable<int> ActiveDailyDateNums(int? selectedDateNum)
    {
        if (selectedDateNum is int selected)
        {
            yield return selected;
        }
        var today = HebrewDateHelper.GetTodayDateNumber();
        if (today != selectedDateNum)
        {
            yield return today;
        }
    }

    /// <summary>
    /// Number of articles attached to a perek, read from the startup counters
    /// (index = perekId - 1). Returns 0 when starter data is not loaded yet or
    /// the id is out of range — callers treat that as "no badge".
    /// </summary>
    public int GetPerekArticlesCount(int perekId) =>
        IsLoaded && perekId >= 1 && perekId <= PerekArticlesCounters.Count
            ? PerekArticlesCounters[perekId - 1]
            : 0;

    /// <summary>
    /// Loads the durable starter cache without touching the network. Startup
    /// awaits only this local step; a cache miss or failure simply means there
    /// is no starter data to show yet.
    /// </summary>
    internal async Task<bool> LoadCachedAsync()
    {
        if (IsLoaded)
        {
            return true;
        }

        try
        {
            if (await LoadFromCacheAsync())
            {
                Console.WriteLine($"Loaded {Authors.Count} authors from cache");
                return true;
            }
        }
        #pragma warning disable S2221 // Deliberate failure boundary: cache load failure proceeds offline without articles
        catch (Exception ex) //NOSONAR — cache load failure proceeds offline without articles.
        {
            #pragma warning restore S2221
            Console.Error.WriteLine($"Cache load failed: {ex}");
        }
        return false;
    }

    /// <summary>
    /// Primary interactive load. Local data wins immediately when present and
    /// the API refreshes in the background; with no usable cache, the caller
    /// awaits one bounded refresh so an online first run can still render.
    /// Failures always keep the last successful in-memory data.
    /// </summary>
    public async Task LoadWithRetryAsync()
    {
        if (IsLoaded)
        {
            return;
        }

        if (await LoadCachedAsync())
        {
            _ = TryRefreshAsync();
            return;
        }

        await TryRefreshAsync();
        if (!IsLoaded)
        {
            Console.WriteLine("No starter data available — proceeding offline without articles");
        }
    }

    /// <summary>
    /// Refreshes starter data from the API in the background. Concurrent
    /// callers share the in-flight request; a failure is log-only and never
    /// clears the last successful data.
    /// </summary>
    public async Task<Exception?> TryRefreshAsync()
    {
        return await RefreshSharedAsync();
    }

    private Task<Exception?> RefreshSharedAsync()
    {
        lock (_refreshGate)
        {
            return _refreshInFlight ??= RefreshOnceAsync();
        }
    }

    /// <summary>
    /// Probes the cheap durable starter revision. Any probe failure keeps the
    /// legacy behavior: try the full refresh rather than strand an otherwise
    /// usable online launch behind a new optional endpoint.
    /// </summary>
    private async Task<string?> TryQueryRevisionAsync()
    {
        try
        {
            var response = await QueryWithTimeoutAsync<StarterRevisionResponse>(
                GetStarterRevisionQuery,
                TimeSpan.FromSeconds(2),
                "GetStarterRevision");
            return response?.StarterRevision;
        }
        #pragma warning disable S2221 // Deliberate compatibility boundary: probe failure falls back to the legacy full refresh
        catch (Exception ex) //NOSONAR — probe failure falls back to the legacy full refresh.
        {
            #pragma warning restore S2221
            Console.Error.WriteLine($"Starter revision probe failed; falling back to full refresh: {ex.Message}");
            return null;
        }
    }

    private async Task<Exception?> RefreshOnceAsync()
    {
        // Let RefreshSharedAsync publish the task before it can complete; a fast
        // cache/network test double may otherwise finish synchronously and
        // leave the in-flight slot permanently occupied.
        await Task.Yield();
        try
        {
            var cachedRevision = _starterRevision;
            if (cachedRevision != null)
            {
                var revision = await TryQueryRevisionAsync();
                if (revision != null && revision == cachedRevision && _perekIllustrationsSnapshotPresent)
                {
                    Console.WriteLine($"Starter revision {revision} unchanged — skipping full refresh");
                    return null;
                }
            }

            Console.WriteLine("Refreshing starter data from API...");
            await LoadFromApiAsync();
            if (IsLoaded)
            {
                Console.WriteLine($"Refreshed {Authors.Count} authors from API");
            }
            return null;
        }
        #pragma warning disable S2221 // Deliberate failure boundary: background refresh failure is log-only
        catch (Exception ex) //NOSONAR — background refresh failure is log-only.
        {
            #pragma warning restore S2221
            Console.Error.WriteLine($"Refresh failed: {ex}");
            return ex;
        }
        finally
        {
            lock (_refreshGate)
            {
                _refreshInFlight = null;
            }
        }
    }

    #region Local cache

    private string CachePath =>
        Path.Join(_fileSystem.AppDataDirectory, CacheFileName);

    private async Task SaveCacheAsync(StarterResponse response)
    {
        try
        {
            var json = JsonSerializer.Serialize(response, StarterJsonContext.Default.StarterResponse);
            await AtomicFile.WriteAllTextAsync(CachePath, json);
        }
        #pragma warning disable S2221 // Deliberate failure boundary: cache save is best-effort
        catch (Exception ex) //NOSONAR — cache save is best-effort.
        {
            #pragma warning restore S2221
            Console.Error.WriteLine($"Failed to save starter cache: {ex}");
        }
    }

    private async Task<bool> LoadFromCacheAsync()
    {
        if (!File.Exists(CachePath))
        {
            return false;
        }

        var json = await File.ReadAllTextAsync(CachePath);
        var response = JsonSerializer.Deserialize(json, StarterJsonContext.Default.StarterResponse);
        if (response?.Starter == null)
        {
            return false;
        }

        ApplyResponse(response);
        IsFromCache = true;
        IsLoaded = true;
        NotifyStarterDataChanged();
        return true;
    }

    private void NotifyStarterDataChanged()
    {
        EventHandler? handler;
        lock (_starterDataChangedGate)
        {
            handler = _starterDataChanged;
        }
        handler?.Invoke(this, EventArgs.Empty);
    }

    #endregion

    #region DTOs for GraphQL response

    // Records used for both GraphQL deserialization and local JSON cache.
    // Source-generated System.Text.Json metadata handles both: StarterJsonContext
    // for the local cache and GraphQLJsonContext for the GraphQL client.
    internal record StarterResponse(StarterData Starter);

    internal record StarterRevisionResponse(string? StarterRevision);

    internal record StarterData(
        List<AuthorData> Authors,
        List<ArticleData> Articles,
        List<int> PerekArticlesCounters,
        List<ArticleHebrewDateOverrideData>? ArticleHebrewDateOverrides = null,
        List<PerekIllustrationData>? PerekIllustrations = null,
        string? Revision = null);

    internal record PerekIllustrationData(
        int Id,
        int PerekId,
        int SortOrder,
        string AltText,
        string Caption,
        string? CaptionMarkdown,
        string? Description,
        string? Credit,
        List<PerekIllustrationVariantData>? Variants)
    {
        public PerekIllustration ToModel() => new()
        {
            Id = Id,
            PerekId = PerekId,
            SortOrder = SortOrder,
            AltText = AltText,
            Caption = Caption,
            CaptionMarkdown = CaptionMarkdown,
            Description = Description,
            Credit = Credit,
            Variants = (Variants ?? [])
                .Select(variant => new PerekIllustrationVariant(
                    variant.Role,
                    variant.Format,
                    variant.Width,
                    variant.Height,
                    variant.S3Key,
                    variant.Bytes))
                .ToList()
        };
    }

    internal record PerekIllustrationVariantData(
        string Role,
        string Format,
        int Width,
        int Height,
        string S3Key,
        int? Bytes);

    /// <summary>One recurring Hebrew month/day -> article assignment (#3098), uniform month numbering (13/14 = Adar I/II).</summary>
    internal record ArticleHebrewDateOverrideData(
        int ArticleId,
        int HebrewMonth,
        int HebrewDay);

    internal record AuthorData(
        int Id,
        int ArticlesCount,
        string Details,
        string Name);

    internal record ArticleData(
        int Id,
        int PerekId,
        int AuthorId,
        string? Abstract,
        string Name,
        int Priority,
        ReadingMetricData? ReadingMetric = null,
        bool CoverageVerified = false,
        List<CoveringSourceData>? CoveringSources = null,
        int? Revision = null);

    /// <summary>One canonical perek+pasuk coordinate an article covers (#2189).</summary>
    internal record CoveringSourceData(int PerekId, int Pasuk);

    /// <summary>Persisted reading metric as the API returns it (issue #2607); serialized into the local cache so offline starts keep the badge.</summary>
    internal record ReadingMetricData(
        int? WordCount,
        int? EstimatedSeconds,
        int WordsPerMinute,
        int CalcVersion,
        string? SourceHash)
    {
        public ReadingMetric ToModel() => new()
        {
            WordCount = WordCount,
            EstimatedSeconds = EstimatedSeconds,
            WordsPerMinute = WordsPerMinute,
            CalcVersion = CalcVersion,
            SourceHash = SourceHash ?? string.Empty
        };
    }

    #endregion
}

/// <summary>
/// System.Text.Json source generator for StarterService cache serialization.
/// Avoids reflection which is problematic with IL trimming in Release builds.
/// </summary>
[System.Text.Json.Serialization.JsonSerializable(typeof(StarterService.StarterResponse))]
internal partial class StarterJsonContext : System.Text.Json.Serialization.JsonSerializerContext { }
