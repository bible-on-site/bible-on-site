using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using BibleOnSite.Models;
using System.Collections.ObjectModel;

namespace BibleOnSite.ViewModels;

/// <summary>
/// ViewModel for displaying articles related to a perek or by an author.
/// Supports filtering by either perek ID or author ID.
/// </summary>
public partial class ArticlesViewModel : ObservableObject
{
    private readonly Services.StarterService _starterService;
    private readonly Services.PerekDataService _perekDataService;
    private readonly Services.IAppNavigator _navigator;
    private readonly Services.ArticleService _articleService;
    private CancellationTokenSource? _searchCancellation;
    /// <summary>The unfiltered listing, restored when the search field clears.</summary>
    private List<Article> _allArticles = new();
    /// <summary>True while the list shows search hits rather than the listing.</summary>
    private bool _searchResultsActive;
#pragma warning disable MVVMTK0045
    [ObservableProperty]
    private int _perekId;

    [ObservableProperty]
    private string _perekTitle = string.Empty;

    [ObservableProperty]
    private int? _authorId;

    [ObservableProperty]
    private string _authorName = string.Empty;

    [ObservableProperty]
    private ObservableCollection<Article> _articles = new();

    [ObservableProperty]
    private bool _isLoading;

    [ObservableProperty]
    private bool _hasArticles;

    [ObservableProperty]
    private string _errorMessage = string.Empty;

    [ObservableProperty]
    private string _searchPhrase = string.Empty;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(ShowSearchStatus))]
    private bool _isSearching;

    /// <summary>Status/availability line for article-content search (never an
    /// error masquerading as an empty list — the listing stays untouched on
    /// failure).</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(EmptyStateText))]
    [NotifyPropertyChangedFor(nameof(ShowSearchStatus))]
    private string _searchMessage = string.Empty;
#pragma warning restore MVVMTK0045

    /// <summary>Empty-list caption: search context wins over the plain "no articles" one.</summary>
    public string EmptyStateText =>
        !HasArticles && !string.IsNullOrEmpty(SearchMessage) ? SearchMessage : "אין מאמרים";

    /// <summary>Whether the search status row (spinner or message) shows.</summary>
    public bool ShowSearchStatus => IsSearching || !string.IsNullOrEmpty(SearchMessage);

    /// <summary>Author portrait shown once above the author article list.</summary>
    public string AuthorImageUrl => IsFilterByAuthor ? Author.ImageUrlFor(AuthorId!.Value) : string.Empty;

    /// <summary>Author-scoped search prompt; the rabbi prefix is never duplicated.</summary>
    public string SearchPlaceholder
    {
        get
        {
            if (!IsFilterByAuthor)
            {
                return "חיפוש תוכן מאמרים...";
            }
            if (AuthorName.StartsWith("רב ", StringComparison.Ordinal))
            {
                return $"חיפוש במאמרי ה{AuthorName}…";
            }
            var name = AuthorName.StartsWith("הרב ", StringComparison.Ordinal)
                ? AuthorName
                : $"הרב {AuthorName}";
            return $"חיפוש במאמרי {name}…";
        }
    }

    /// <summary>
    /// Gets whether we are filtering by perek.
    /// </summary>
    public bool IsFilterByPerek => PerekId > 0;

    /// <summary>
    /// Gets whether we are filtering by author.
    /// </summary>
    public bool IsFilterByAuthor => AuthorId.HasValue && AuthorId > 0;

    /// <summary>
    /// Gets the display title based on filter mode.
    /// </summary>
    public string DisplayTitle
    {
        get
        {
            if (IsFilterByAuthor)
            {
                return $"מאמרים של {AuthorName}";
            }

            return $"מאמרים על {PerekTitle}";
        }
    }

    partial void OnAuthorIdChanged(int? value)
    {
        // A new author means a new search scope: drop the previous context's
        // pending responses and the stale list before reloading.
        _searchCancellation?.Cancel();
        _searchCancellation?.Dispose();
        _searchCancellation = null;
        _searchResultsActive = false;
        SearchPhrase = string.Empty;
        SearchMessage = string.Empty;
        OnPropertyChanged(nameof(DisplayTitle));
        OnPropertyChanged(nameof(IsFilterByAuthor));
        OnPropertyChanged(nameof(IsFilterByPerek));
        OnPropertyChanged(nameof(AuthorImageUrl));
        OnPropertyChanged(nameof(SearchPlaceholder));
    }

    partial void OnAuthorNameChanged(string value)
    {
        OnPropertyChanged(nameof(DisplayTitle));
        OnPropertyChanged(nameof(SearchPlaceholder));
    }

    partial void OnPerekIdChanged(int value)
    {
        OnPropertyChanged(nameof(DisplayTitle));
        OnPropertyChanged(nameof(IsFilterByAuthor));
        OnPropertyChanged(nameof(IsFilterByPerek));
    }

    partial void OnPerekTitleChanged(string value)
    {
        OnPropertyChanged(nameof(DisplayTitle));
    }

    public ArticlesViewModel() : this(Services.StarterService.Instance, Services.PerekDataService.Instance,
        Services.ShellAppNavigator.Instance)
    {
    }

    public ArticlesViewModel(Services.StarterService starterService, Services.PerekDataService perekDataService,
        Services.IAppNavigator navigator) : this(starterService, perekDataService, navigator, Services.ArticleService.Instance)
    {
    }

    public ArticlesViewModel(Services.StarterService starterService, Services.PerekDataService perekDataService,
        Services.IAppNavigator navigator, Services.ArticleService articleService)
    {
        _starterService = starterService;
        _perekDataService = perekDataService;
        _navigator = navigator;
        _articleService = articleService;
    }

    /// <summary>
    /// Sets the articles collection (useful for testing and initialization).
    /// </summary>
    public void SetArticles(IEnumerable<Article> articles)
    {
        var list = articles.ToList();
        // Every writer funnels here; while search hits are on screen the
        // latest listing refresh becomes the restore target instead of the hits.
        if (!_searchResultsActive)
        {
            _allArticles = list;
        }
        Articles.Clear();
        foreach (var article in list)
        {
            Articles.Add(article);
        }
        HasArticles = Articles.Count > 0;
        OnPropertyChanged(nameof(EmptyStateText));
    }

#if MAUI
    /// <summary>Debounce before the server round-trip; rapid typing must not
    /// fire a request per keystroke.</summary>
    private static readonly TimeSpan SearchDebounce = TimeSpan.FromMilliseconds(300);
    /// <summary>Page size for author-scoped content search.</summary>
    private const int AuthorSearchLimit = 50;

    /// <summary>
    /// Applies an article-content search scoped to the current author. An
    /// empty phrase restores the normal listing; a failed/unavailable search
    /// reports through <see cref="SearchMessage"/> and keeps the list as-is.
    /// </summary>
    public async Task ApplySearchAsync(string? phrase)
    {
        _searchCancellation?.Cancel();
        _searchCancellation?.Dispose();
        _searchCancellation = null;
        if (!IsFilterByAuthor)
        {
            return;
        }
        if (string.IsNullOrWhiteSpace(phrase))
        {
            _searchResultsActive = false;
            SetArticles(_allArticles);
            SearchMessage = string.Empty;
            IsSearching = false;
            return;
        }
        var cts = _searchCancellation = new CancellationTokenSource();
        var token = cts.Token;
        var authorId = AuthorId!.Value;
        try
        {
            IsSearching = true;
            SearchMessage = string.Empty;
            await Task.Delay(SearchDebounce, token);
            // ArticleService honours the linked token itself: a superseded
            // search surfaces as OperationCanceledException, handled below.
            var page = await _articleService.SearchArticlesAsync(phrase, AuthorSearchLimit, authorId, token);
            if (page == null)
            {
                SearchMessage = "חיפוש תוכן מאמרים זמין רק עם חיבור רשת";
                return;
            }
            _searchResultsActive = true;
            SetArticles(page.Hits.Select(MapHit));
            SearchMessage = page.Hits.Count == 0 ? "לא נמצאו מאמרים התואמים את החיפוש" : string.Empty;
        }
        catch (OperationCanceledException) when (token.IsCancellationRequested)
        {
            // A newer query or an author switch owns the list now.
        }
        #pragma warning disable S2221 // Deliberate failure boundary: author search failure surfaces as a user message
        catch (Exception ex) //NOSONAR — author search failure surfaces as a user message.
        {
            #pragma warning restore S2221
            if (!token.IsCancellationRequested)
            {
                SearchMessage = "חיפוש תוכן מאמרים דורש חיבור רשת תקין";
                Console.Error.WriteLine($"Author article search failed: {ex}");
            }
        }
        finally
        {
            if (!token.IsCancellationRequested)
            {
                IsSearching = false;
            }
        }
    }

    private Article MapHit(Services.ArticleService.ArticleSearchHit hit)
    {
        var author = _starterService.Authors.FirstOrDefault(a => a.Id == hit.AuthorId)
            ?? new Author { Id = hit.AuthorId, Name = hit.AuthorName, Details = string.Empty };
        var cached = _allArticles.FirstOrDefault(article => article.Id == hit.ArticleId);
        return new Article
        {
            Id = hit.ArticleId,
            PerekId = hit.PerekId,
            AuthorId = hit.AuthorId,
            Abstract = hit.Abstract,
            OpeningPreview = cached?.OpeningPreview,
            SearchExcerpt = hit.Excerpt,
            Name = hit.Name,
            PerekDisplayName = string.IsNullOrEmpty(hit.Source)
                ? _perekDataService.GetPerekSource(hit.PerekId)
                : hit.Source,
            // The hit excerpt is the *match context*; the badge still uses the
            // stored full-article metric (#2607).
            ReadingMetric = hit.ReadingMetric,
            Author = author
        };
    }
#endif

#if MAUI
    /// <summary>
    /// Loads articles for the current filter (perek or author).
    /// Uses cached Starter data for instant loading (no API calls).
    /// </summary>
    [RelayCommand]
    public async Task LoadArticlesAsync()
    {
        try
        {
            IsLoading = true;
            ErrorMessage = string.Empty;

            // Ensure Starter data is loaded
#if DEBUG
            await _starterService.LoadAsync(forceReload: true);
#else
            if (!_starterService.IsLoaded)
            {
                await _starterService.LoadAsync();
            }
#endif

            IEnumerable<Article> articles;

            if (IsFilterByAuthor && AuthorId.HasValue)
            {
                // Use cached Starter data - instant, no API call
                articles = _starterService.GetArticlesByAuthorId(AuthorId.Value);

                // Populate PerekDisplayName for each article (needed when showing articles by author)
                foreach (var article in articles)
                {
                    article.PerekDisplayName = _perekDataService.GetPerekSource(article.PerekId);
                }
            }
            else if (IsFilterByPerek)
            {
                // Use cached Starter data - instant, no API call
                articles = _starterService.GetArticlesByPerekId(PerekId);
            }
            else
            {
                articles = Array.Empty<Article>();
            }

            SetArticles(articles);
            if (IsFilterByAuthor)
            {
                // The starter rows are already a complete usable listing; do
                // not keep the loading overlay over them while previews refresh.
                IsLoading = false;
                await RefreshAuthorOpeningPreviewsAsync(AuthorId!.Value);
            }
        }
        #pragma warning disable S2221 // Deliberate failure boundary: articles load failure surfaces as a user message
        catch (Exception ex) //NOSONAR — articles load failure surfaces as a user message.
        {
            #pragma warning restore S2221
            ErrorMessage = $"שגיאה בטעינת המאמרים: {ex.Message}";
            Console.Error.WriteLine($"Error loading articles: {ex}");
        }
        finally
        {
            IsLoading = false;
        }
    }

    /// <summary>Replaces the instantly rendered cached author listing with the
    /// same list carrying bounded opening previews. Cached rows stay on screen
    /// when the network or an older API cannot supply the preview field.</summary>
    private async Task RefreshAuthorOpeningPreviewsAsync(int authorId)
    {
        try
        {
            var articles = await _articleService.GetArticlesByAuthorIdAsync(authorId);
            if (AuthorId != authorId || articles.Count == 0)
            {
                return;
            }
            foreach (var article in articles)
            {
                article.PerekDisplayName = _perekDataService.GetPerekSource(article.PerekId);
            }
            if (_searchResultsActive)
            {
                // Keep the hits on screen, but make the refreshed previews the
                // listing restored when the search field clears.
                _allArticles = articles;
                return;
            }
            SetArticles(articles);
        }
        #pragma warning disable S2221 // Deliberate failure boundary: cached articles remain usable without previews
        catch (Exception ex) //NOSONAR — cached articles remain usable when preview refresh fails.
        {
            #pragma warning restore S2221
            Console.Error.WriteLine($"Author article preview refresh failed for {authorId}: {ex}");
        }
    }

    /// <summary>
    /// Opens an article for reading.
    /// </summary>
    [RelayCommand]
    public async Task OpenArticleAsync(Article article)
    {
        if (article == null)
        {
            return;
        }

        // Navigate to article detail page
        try
        {
            await _navigator.GoToAsync($"articleDetail?articleId={article.Id}&perekId={article.PerekId}");
        }
        #pragma warning disable S2221 // Deliberate failure boundary: navigation failure must not crash the caller
        catch (Exception ex) //NOSONAR — navigation failure must not crash the caller.
        {
            #pragma warning restore S2221
            Console.Error.WriteLine($"Article navigation failed for {article.Id}: {ex}");
        }
    }
#endif
}
