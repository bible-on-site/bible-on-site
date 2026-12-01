using System.Collections.ObjectModel;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using BibleOnSite.Models;

namespace BibleOnSite.ViewModels;

/// <summary>
/// ViewModel for displaying authors list with search functionality.
/// </summary>
public partial class AuthorsViewModel : ObservableObject
{
    private readonly Services.StarterService _starterService;
    private readonly IMainThreadMarshaller _mainThread;
    private bool _listeningToStarter;
    private bool _completedInitialLoad;

    public AuthorsViewModel() : this(Services.StarterService.Instance) { }

    public AuthorsViewModel(Services.StarterService starterService)
        : this(starterService, MainThreadMarshaller.Instance) { }

    internal AuthorsViewModel(Services.StarterService starterService, IMainThreadMarshaller mainThread)
    {
        _starterService = starterService;
        _mainThread = mainThread;
        AttachStarterUpdates();
    }

    private const string SearchPhraseAll = "*";

#pragma warning disable MVVMTK0045
    [ObservableProperty]
    private ObservableCollection<Author> _authors = new();

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(FilteredAuthors))]
    [NotifyPropertyChangedFor(nameof(EmptyStateMessage))]
    private string _searchPhrase = string.Empty;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(ShowEmptyState))]
    private bool _isLoading;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HasError))]
    [NotifyPropertyChangedFor(nameof(HasBlockingError))]
    [NotifyPropertyChangedFor(nameof(HasRefreshError))]
    [NotifyPropertyChangedFor(nameof(ShowEmptyState))]
    private string _errorMessage = string.Empty;
#pragma warning restore MVVMTK0045

    public bool HasError => !string.IsNullOrEmpty(ErrorMessage);
    public bool HasBlockingError => HasError && Authors.Count == 0;
    public bool HasRefreshError => HasError && Authors.Count > 0;
    public bool ShowEmptyState => !IsLoading && !HasBlockingError;

    /// <summary>A genuinely empty successful result, never the failure fallback.</summary>
    public string EmptyStateMessage => string.IsNullOrWhiteSpace(SearchPhrase)
        ? "אין רבנים זמינים כרגע"
        : "לא נמצאו רבנים התואמים את החיפוש";

    /// <summary>
    /// Gets the optimized search phrase with whitespace trimmed and "הרב" prefix removed.
    /// </summary>
    public string OptimizedSearchPhrase
    {
        get
        {
            if (string.IsNullOrWhiteSpace(SearchPhrase))
            {
                return SearchPhraseAll;
            }

            return SearchPhrase.Trim().Replace("הרב ", string.Empty);
        }
    }

    /// <summary>
    /// Gets the filtered list of authors based on the search phrase.
    /// </summary>
    public List<Author> FilteredAuthors
    {
        get
        {
            var authorsWithArticles = Authors.Where(a => a.ArticlesCount > 0);

            if (OptimizedSearchPhrase == SearchPhraseAll)
            {
                return authorsWithArticles.ToList();
            }

            var searchTerm = OptimizedSearchPhrase.ToLowerInvariant();

            return authorsWithArticles
                .Where(author =>
                {
                    // Search in name (removing "הרב" prefix for matching)
                    var nameWithoutPrefix = author.Name.Replace("הרב ", string.Empty);
                    return nameWithoutPrefix.Contains(searchTerm, StringComparison.OrdinalIgnoreCase) ||
                           author.Name.Contains(searchTerm, StringComparison.OrdinalIgnoreCase);
                })
                .ToList();
        }
    }

    /// <summary>
    /// Sets the authors collection (useful for testing and initialization).
    /// </summary>
    public void SetAuthors(IEnumerable<Author> authors)
    {
        Authors.Clear();
        foreach (var author in authors)
        {
            Authors.Add(author);
        }
        OnPropertyChanged(nameof(FilteredAuthors));
        OnPropertyChanged(nameof(HasBlockingError));
        OnPropertyChanged(nameof(HasRefreshError));
        OnPropertyChanged(nameof(ShowEmptyState));
    }

    /// <summary>Receives background starter snapshots while the page is open.</summary>
    public void AttachStarterUpdates()
    {
        if (_listeningToStarter)
        {
            return;
        }
        _starterService.StarterDataChanged += OnStarterDataChanged;
        _listeningToStarter = true;
    }

    /// <summary>Stops retaining the page through the singleton starter service.</summary>
    public void DetachStarterUpdates()
    {
        if (!_listeningToStarter)
        {
            return;
        }
        _starterService.StarterDataChanged -= OnStarterDataChanged;
        _listeningToStarter = false;
    }

    private void OnStarterDataChanged(object? sender, EventArgs e)
    {
        void ApplySnapshot()
        {
            SetAuthors(_starterService.Authors);
            // Only a fresh API snapshot proves connectivity recovered. A cache
            // notification can fill the list while the refresh error is still
            // accurate, so it must not clear that banner by itself (#3935).
            if (!_starterService.IsFromCache)
            {
                ErrorMessage = string.Empty;
            }
        }
        if (_mainThread.IsMainThread)
        {
            ApplySnapshot();
        }
        else
        {
            _mainThread.BeginInvokeOnMainThread(ApplySnapshot);
        }
    }

#if MAUI
    /// <summary>Initial page load; once a snapshot exists it is not refetched implicitly.</summary>
    [RelayCommand]
    public async Task LoadAuthorsAsync()
    {
        if (_completedInitialLoad && _starterService.IsLoaded)
        {
            SetAuthors(_starterService.Authors);
            return;
        }

        await LoadAuthorsCoreAsync();
        _completedInitialLoad = true;
    }

    /// <summary>User-initiated retry; always shares/triggers a real network refresh.</summary>
    [RelayCommand]
    public async Task RetryLoadAuthorsAsync() => await LoadAuthorsCoreAsync();

    private async Task LoadAuthorsCoreAsync()
    {
        try
        {
            ErrorMessage = string.Empty;
            IsLoading = Authors.Count == 0;

            if (await _starterService.LoadCachedAsync())
            {
                SetAuthors(_starterService.Authors);
                IsLoading = false;
            }

            // Cached authors render before this bounded refresh completes. A
            // failure never clears them; success replaces the visible snapshot
            // while SearchPhrase remains untouched.
            var refreshError = await _starterService.TryRefreshAsync();
            if (_starterService.IsLoaded)
            {
                SetAuthors(_starterService.Authors);
            }
            if (refreshError != null)
            {
                ErrorMessage = $"שגיאה בטעינת הרבנים: {refreshError.Message}";
            }
        }
        #pragma warning disable S2221 // Deliberate failure boundary: authors load failure surfaces as a user message
        catch (Exception ex) //NOSONAR — authors load failure surfaces as a user message.
        {
            #pragma warning restore S2221
            ErrorMessage = $"שגיאה בטעינת הרבנים: {ex.Message}";
            Console.Error.WriteLine($"Error loading authors: {ex}");
        }
        finally
        {
            IsLoading = false;
        }
    }
#endif
}

/// <summary>
/// Marshals work onto the platform main thread. Injecting it keeps the
/// marshalling branches testable off-device, where MAUI's reference assembly
/// has no dispatcher at all.
/// </summary>
internal interface IMainThreadMarshaller
{
    bool IsMainThread { get; }
    void BeginInvokeOnMainThread(Action action);
}

[System.Diagnostics.CodeAnalysis.ExcludeFromCodeCoverage(Justification = "Platform-only MainThread delegation; the injectable seam lets unit tests cover the marshalling branches in AuthorsViewModel.")]
internal sealed class MainThreadMarshaller : IMainThreadMarshaller
{
    public static readonly MainThreadMarshaller Instance = new();

    private MainThreadMarshaller() { }

    public bool IsMainThread => MainThread.IsMainThread;

    public void BeginInvokeOnMainThread(Action action) => MainThread.BeginInvokeOnMainThread(action);
}
