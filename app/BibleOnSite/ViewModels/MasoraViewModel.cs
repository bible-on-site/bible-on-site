using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using BibleOnSite.Helpers;
using BibleOnSite.Models;
using BibleOnSite.Services;

namespace BibleOnSite.ViewModels;

/// <summary>
/// ViewModel for the מסורה על הפרק reader — Masoretic parasha units delimited by
/// ptuha/stuma breaks. Mirrors <see cref="PerekViewModel"/>'s carousel +
/// perushim + articles pipeline, but navigates stable unit ids (1..N) whose
/// rows are canonical pesukim clipped to the unit's inclusive ranges —
/// scripture is resolved from the existing corpus, never copied.
/// </summary>
// Codacy: S2333 false positive — partial is required by the MVVM source
// generators ([ObservableProperty]/[RelayCommand]) and the Perushim part.
#pragma warning disable S2333
public partial class MasoraViewModel : ObservableObject, IPerushimSheetViewModel //NOSONAR
#pragma warning restore S2333
{
    private readonly MasoraDataService _masoraDataService;
    private readonly PerekDataService _perekDataService;
    private readonly PerushimCatalogService _catalogService;
    private readonly PerushimNotesService _notesService;
    private readonly IAppNavigator _navigator;
    private readonly IFileSystem _fileSystem;
    private readonly IShare _share;
    private readonly PreferencesService _preferencesService;
    private readonly Func<int, Task<List<Article>>>? _articlesLoader;
    private readonly Func<int, bool> _hasPerekAudio;
    private readonly Func<int, RecitationTrack?> _getTrack;

    // Using fields with [ObservableProperty] - the MVVMTK0045 warnings are acceptable
    // as we're not targeting AOT scenarios for WinRT marshalling.
#pragma warning disable MVVMTK0045
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(UnitId))]
    [NotifyPropertyChangedFor(nameof(IsTaamimApplicable))]
    [NotifyPropertyChangedFor(nameof(Heading))]
    [NotifyPropertyChangedFor(nameof(SeferId))]
    [NotifyPropertyChangedFor(nameof(SeferName))]
    [NotifyPropertyChangedFor(nameof(UnitOrder))]
    [NotifyPropertyChangedFor(nameof(ClosingBreakLabel))]
    [NotifyPropertyChangedFor(nameof(HasClosingBreak))]
    [NotifyPropertyChangedFor(nameof(UnitPositionText))]
    [NotifyPropertyChangedFor(nameof(NextUnitId))]
    [NotifyPropertyChangedFor(nameof(PreviousUnitId))]
    [NotifyPropertyChangedFor(nameof(CanGoToNextUnit))]
    [NotifyPropertyChangedFor(nameof(CanGoToPreviousUnit))]
    [NotifyPropertyChangedFor(nameof(ArticlesCount))]
    [NotifyPropertyChangedFor(nameof(HasArticles))]
    [NotifyPropertyChangedFor(nameof(PerushimCount))]
    [NotifyPropertyChangedFor(nameof(HasPerushim))]
#if MAUI
    [NotifyCanExecuteChangedFor(nameof(LoadNextCommand))]
    [NotifyCanExecuteChangedFor(nameof(LoadPreviousCommand))]
#endif
    private MasoraUnit? _unit;

    /// <summary>Carousel collection holding all units for swipe navigation.</summary>
    [ObservableProperty]
    private System.Collections.ObjectModel.ObservableCollection<MasoraUnit> _carouselUnits = new();

    /// <summary>Current carousel position (index into <see cref="CarouselUnits"/>).</summary>
    [ObservableProperty]
    private int _carouselPosition;

    /// <summary>Currently displayed carousel unit.</summary>
    [ObservableProperty]
    private MasoraUnit? _currentCarouselUnit;

    /// <summary>Available perushim for the current unit (union over its perakim, priority order).</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(FilteredPerushim))]
    private List<Perush> _perushim = new();

    /// <summary>Perush IDs that are currently checked (shown inline with text).</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(PerushimSelectionStatus))]
    [NotifyPropertyChangedFor(nameof(PerushimLimitReached))]
    private List<int> _checkedPerushim = new();

    /// <summary>Whether the perushim notes database is available (PAD or HTTP downloaded).</summary>
    [ObservableProperty]
    private bool _perushimNotesAvailable;

    /// <summary>Whether the first-launch notes pack is still materializing off the reader path (#2430).</summary>
    [ObservableProperty]
    private bool _perushimNotesPending;

    /// <summary>Whether the perushim catalog is available (bundled).</summary>
    [ObservableProperty]
    private bool _perushimCatalogAvailable;

    /// <summary>Articles overlapping the current unit's ranges (for the articles panel/badge).</summary>
    [ObservableProperty]
    private List<Article> _articles = new();

    /// <summary>Used for article list selection highlight (rounded, theme-aware).</summary>
    [ObservableProperty]
    private int? _selectedArticleId;

    /// <summary>Font scaling factor from user preferences (0.5-2.0).</summary>
    [ObservableProperty]
    private double _fontFactor = 1.0;
#pragma warning restore MVVMTK0045

    /// <summary>Message shown when no perushim (empty list or not available).</summary>
    public string PerushimEmptyMessage =>
        Perushim.Count > 0 && !string.IsNullOrWhiteSpace(PerushNameFilter) ? "לא נמצאו פירושים תואמים" :
        !PerushimCatalogAvailable ? "אין קטלוג פירושים" :
        PerushimNotesPending ? "טוען פירושים..." :
        !PerushimNotesAvailable ? "להוריד פירושים" :
        "אין פרשנות לפרשה זו";

    /// <summary>Whether to show the download perushim button (notes not yet available).</summary>
    public bool ShowDownloadPerushimButton => PerushimCatalogAvailable && !PerushimNotesAvailable && !PerushimNotesPending;

    /// <summary>
    /// The production articles loader — reads the StarterService startup
    /// snapshot (all articles + authors already in memory, ordered by
    /// Priority), so unit swipes issue no GraphQL round-trips. Lives on the
    /// parameterless ctor — not inside the injectable ctor — so tests can
    /// still exercise the loader-free path in LoadArticlesAsync.
    /// </summary>
    private static Func<int, Task<List<Article>>>? DefaultArticlesLoader =>
#if MAUI
        perekId => Task.FromResult(StarterService.Instance.GetArticlesByPerekId(perekId));
#else
        null;
#endif

    public MasoraViewModel() : this(MasoraDataService.Instance, PerekDataService.Instance,
        PreferencesService.Instance, null, null, DefaultArticlesLoader)
    {
    }

    public MasoraViewModel(MasoraDataService masoraDataService, PerekDataService perekDataService,
        PreferencesService preferencesService, PerushimCatalogService? catalogService,
        PerushimNotesService? notesService, Func<int, Task<List<Article>>>? articlesLoader)
        : this(masoraDataService, perekDataService, preferencesService, catalogService, notesService,
            articlesLoader, null, null, null, null)
    {
    }

    public MasoraViewModel(MasoraDataService masoraDataService, PerekDataService perekDataService,
        PreferencesService preferencesService, PerushimCatalogService? catalogService,
        PerushimNotesService? notesService, Func<int, Task<List<Article>>>? articlesLoader,
        IAppNavigator? navigator, IFileSystem? fileSystem, IShare? share)
        : this(masoraDataService, perekDataService, preferencesService, catalogService, notesService,
            articlesLoader, navigator, fileSystem, share, null)
    {
    }

    public MasoraViewModel(MasoraDataService masoraDataService, PerekDataService perekDataService,
        PreferencesService preferencesService, PerushimCatalogService? catalogService,
        PerushimNotesService? notesService, Func<int, Task<List<Article>>>? articlesLoader,
        IAppNavigator? navigator, IFileSystem? fileSystem, IShare? share,
        Func<int, bool>? hasPerekAudio)
        : this(masoraDataService, perekDataService, preferencesService, catalogService, notesService,
            articlesLoader, navigator, fileSystem, share, hasPerekAudio, null)
    {
    }

    public MasoraViewModel(MasoraDataService masoraDataService, PerekDataService perekDataService,
        PreferencesService preferencesService, PerushimCatalogService? catalogService,
        PerushimNotesService? notesService, Func<int, Task<List<Article>>>? articlesLoader,
        IAppNavigator? navigator, IFileSystem? fileSystem, IShare? share,
        Func<int, bool>? hasPerekAudio, Func<int, RecitationTrack?>? getTrack)
    {
        _masoraDataService = masoraDataService;
        _perekDataService = perekDataService;
        _preferencesService = preferencesService;
        _catalogService = catalogService ?? PerushimCatalogService.Instance;
        _notesService = notesService ?? PerushimNotesService.Instance;
        _navigator = navigator ?? ShellAppNavigator.Instance;
        _fileSystem = fileSystem ?? FileSystem.Current;
        _share = share ?? Share.Default;
#if MAUI
        InitializePerushimController();
#endif
        _articlesLoader = articlesLoader;
        _hasPerekAudio = hasPerekAudio ?? (static perekId => RecitationService.Instance.HasAudio(perekId));
        _getTrack = getTrack ?? (static perekId => RecitationService.Instance.GetTrack(perekId));

        // Sync FontFactor from preferences and listen for changes
        _fontFactor = _preferencesService.PasukFontFactor;
        WeakPreferencesSubscription.Subscribe(this, _preferencesService, static model => model.RefreshPreferences());
    }

    #region Unit Properties

    public int UnitId => Unit?.UnitId ?? 0;

    /// <summary>Whether the displayed unit overlaps either עשרת הדברות passage.</summary>
    public bool IsTaamimApplicable => TaamimVariants.RangesOverlapPassage(Unit?.Ranges ?? []);

    public string Heading => Unit?.Heading ?? string.Empty;

    public int SeferId => Unit?.SeferId ?? 0;

    public string SeferName => Unit?.SeferName ?? string.Empty;

    public int UnitOrder => Unit?.UnitOrder ?? 0;

    /// <summary>"פרשה פתוחה"/"פרשה סתומה", empty for the sefer-closing unit.</summary>
    public string ClosingBreakLabel => Unit?.ClosingBreakLabel ?? string.Empty;

    public bool HasClosingBreak => Unit?.HasClosingBreak ?? false;

    /// <summary>"פרשה N מתוך M" — the unit's place inside the whole division.</summary>
    public string UnitPositionText =>
        Unit == null ? string.Empty : $"פרשה {UnitId} מתוך {_masoraDataService.UnitCount}";

    public int NextUnitId => _masoraDataService.GetAdjacentUnits(UnitId).Next?.UnitId ?? 0;

    public int PreviousUnitId => _masoraDataService.GetAdjacentUnits(UnitId).Prev?.UnitId ?? 0;

    /// <summary>True when next-unit navigation should be enabled.</summary>
    public bool CanGoToNextUnit => NextUnitId > 0;

    /// <summary>True when previous-unit navigation should be enabled.</summary>
    public bool CanGoToPreviousUnit => PreviousUnitId > 0;

    /// <summary>The count of articles overlapping the current unit.</summary>
    public int ArticlesCount => Articles.Count;

    /// <summary>Whether the current unit has any overlapping articles.</summary>
    public bool HasArticles => ArticlesCount > 0;

    /// <summary>Find commentary names in the selection menu — narrows the
    /// visible picker rows to matching perushim (#3306).</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(FilteredPerushim))]
    [NotifyPropertyChangedFor(nameof(PerushimEmptyMessage))]
    private string _perushNameFilter = string.Empty;

    /// <summary>Perushim matching <see cref="PerushNameFilter"/> — the picker
    /// rows bind this, so typing filters the list in place; an empty filter
    /// restores all of <see cref="Perushim"/>.</summary>
    public List<Perush> FilteredPerushim
    {
        get
        {
            if (string.IsNullOrWhiteSpace(PerushNameFilter))
            {
                return Perushim;
            }
            var filter = SearchText.Normalize(PerushNameFilter);
            return Perushim.Where(p => SearchText.Normalize(p.Name)
                .Contains(filter, StringComparison.Ordinal)).ToList();
        }
    }

    public int PerushimCount => Perushim.Count;

    /// <summary>Whether the current unit has any perushim.</summary>
    public bool HasPerushim => PerushimCount > 0;

    /// <summary>
    /// קריינות — mirrors the global preference (העדפות → על הפרק, default on).
    /// Setting it writes through to <see cref="PreferencesService.QriynotEnabled"/>.
    /// </summary>
    public bool IsQriynotEnabled
    {
        get => _preferencesService.QriynotEnabled;
        set
        {
            if (_preferencesService.QriynotEnabled == value)
            {
                return;
            }

            _preferencesService.QriynotEnabled = value;
            OnPropertyChanged();
            OnPropertyChanged(nameof(ShowHeaderPlayButton));
        }
    }

    /// <summary>Whether a recitation is downloaded for at least one perek of the displayed unit.</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(ShowHeaderPlayButton))]
    private bool _hasCurrentUnitRecitation;

    /// <summary>The header play button shows only while קריינות is checked and audio exists.</summary>
    public bool ShowHeaderPlayButton => IsQriynotEnabled && HasCurrentUnitRecitation;

#pragma warning disable S1172 // ObservableProperty generates this hook with both values.
    partial void OnUnitChanged(MasoraUnit? oldValue, MasoraUnit? newValue)
#pragma warning restore S1172
    {
        // Selection flags live on the rows' pasuk objects — clear them on
        // the unit being left, or its cached rows keep showing a phantom
        // selection after ClearSelected() only reaches the new unit's rows.
        if (oldValue is not null && !ReferenceEquals(oldValue, newValue))
        {
            foreach (var pasuk in oldValue.Rows.Select(row => row.Pasuk).Where(pasuk => pasuk.IsSelected))
            {
                pasuk.IsSelected = false;
            }
        }

        RefreshRecitationAvailability();
    }

    /// <summary>
    /// Re-evaluates whether the currently displayed unit has any playable
    /// recitation — controls the קריינות menu item and header play button.
    /// Called when the unit changes and after the recitation package updates.
    /// </summary>
    public void RefreshRecitationAvailability()
    {
        // The shared planner is the source of truth for what unit playback
        // would produce — a unit whose only downloaded audio is an
        // unaligned track behind partial slices gets no clip, so offering
        // its play button would be dead UI.
        HasCurrentUnitRecitation = Unit is { } current &&
            RecitationRangePlanner.SegmentsForSlices(
                MasoraUnitText.PerekSlicesForUnit(current),
                GetLoadedPasukim,
                _getTrack,
                _hasPerekAudio,
                _preferencesService.RecitationVersePauseMs >= 0).Count > 0;
    }

    #endregion

    #region Selection

    /// <summary>Canonical positions of the selected pesukim — (perekId, pasukNum).</summary>
#pragma warning disable MVVMTK0045 // Same accepted warning as the fields above.
    [ObservableProperty]
    private List<(int PerekId, int PasukNum)> _selectedPasukim = new();
#pragma warning restore MVVMTK0045

    /// <summary>Selected-pasuk count — drives the reader's selection bar.</summary>
    public int SelectedPasukCount => SelectedPasukim.Count;

    /// <summary>Toggles selection of a rendered pasuk (keyed canonically so a
    /// pasuk repeated across ranges toggles once).</summary>
    public void ToggleSelectedPasuk(int perekId, int pasukNum)
    {
        var list = new List<(int PerekId, int PasukNum)>(SelectedPasukim);
        var key = (perekId, pasukNum);
        if (list.Contains(key))
        {
            list.Remove(key);
        }
        else
        {
            list.Add(key);
        }
        SelectedPasukim = list;

        if (Unit != null)
        {
            foreach (var row in Unit.Rows)
            {
                if (row.PerekId == perekId && row.PasukNum == pasukNum)
                {
                    row.Pasuk.IsSelected = list.Contains(key);
                }
            }
        }
        OnPropertyChanged(nameof(SelectedPasukCount));
    }

    /// <summary>Clears the whole selection.</summary>
    public void ClearSelected()
    {
        if (Unit != null)
        {
            foreach (var pasuk in Unit.Rows.Select(row => row.Pasuk).Where(pasuk => pasuk.IsSelected))
            {
                pasuk.IsSelected = false;
            }
        }
        SelectedPasukim = new List<(int PerekId, int PasukNum)>();
        OnPropertyChanged(nameof(SelectedPasukCount));
    }

    /// <summary>Whether a canonical pasuk position is selected.</summary>
    public bool IsPasukSelected(int perekId, int pasukNum) =>
        SelectedPasukim.Contains((perekId, pasukNum));

    /// <summary>Selected pesukim in reader order (for share/copy).</summary>
    public List<(int PerekId, Pasuk Pasuk)> GetSelectedPesukim()
    {
        if (Unit == null || SelectedPasukim.Count == 0)
        {
            return new List<(int, Pasuk)>();
        }
        var selected = new HashSet<(int, int)>(SelectedPasukim);
        var seen = new HashSet<(int, int)>();
        var result = new List<(int PerekId, Pasuk Pasuk)>();
        foreach (var row in Unit.Rows)
        {
            var key = (row.PerekId, row.PasukNum);
            if (selected.Contains(key) && seen.Add(key))
            {
                result.Add((row.PerekId, row.Pasuk));
            }
        }
        return result;
    }

    #endregion

#if MAUI
    #region Load Methods

    /// <summary>
    /// Asynchronously loads a unit by its stable id: resolves ranges against
    /// the canonical pesukim corpus, clips boundary pesukim, then loads
    /// perushim and initializes the carousel.
    /// </summary>
    public async Task LoadByUnitIdAsync(int unitId)
    {
        if (!_masoraDataService.IsLoaded)
        {
            await _masoraDataService.LoadAsync();
        }
        if (!_perekDataService.IsLoaded)
        {
            await _perekDataService.LoadAsync();
        }

        var unit = _masoraDataService.GetUnit(unitId);
        if (unit == null)
        {
            return;
        }

        await EnsureRowsLoadedAsync(unit);
        SetUnit(unit);
        await LoadPerushimAsync(unit);
        await InitializeCarouselAsync();
    }

    /// <summary>
    /// Raised when the ViewModel needs the CarouselView to jump to a new position.
    /// The code-behind subscribes and calls <c>ScrollTo(index, animate: false)</c>
    /// so the CarouselView jumps instantly instead of animating through every
    /// intermediate item.
    /// </summary>
    public event EventHandler<int>? NavigationRequested;

    /// <summary>
    /// Navigates to a unit by id. Prepares all ViewModel state first, then
    /// asks the code-behind to scroll the CarouselView without animation.
    /// </summary>
    public async Task NavigateToUnitAsync(int unitId)
    {
        var index = _masoraDataService.GetUnitIndex(unitId);
        if (CarouselUnits.Count > 0 && index >= 0)
        {
            var target = _masoraDataService.GetUnit(unitId);
            if (target != null)
            {
                await EnsureRowsLoadedAsync(target);
                SetUnit(target);
                // Load perushim before scrolling so the UI doesn't flash
                await LoadPerushimAsync(target);
                // Ask code-behind to scroll without animation
                NavigationRequested?.Invoke(this, index);
            }
        }
        else
        {
            // Carousel not yet initialized — full load
            await LoadByUnitIdAsync(unitId);
        }
    }

    /// <summary>
    /// Loads the next unit in canonical order.
    /// </summary>
    [RelayCommand(CanExecute = nameof(CanGoToNextUnit))]
    public async Task LoadNextAsync()
    {
        if (NextUnitId > 0 && NextUnitId != UnitId)
        {
            await NavigateToUnitAsync(NextUnitId);
        }
    }

    /// <summary>
    /// Loads the previous unit in canonical order.
    /// </summary>
    [RelayCommand(CanExecute = nameof(CanGoToPreviousUnit))]
    public async Task LoadPreviousAsync()
    {
        if (PreviousUnitId > 0 && PreviousUnitId != UnitId)
        {
            await NavigateToUnitAsync(PreviousUnitId);
        }
    }

    /// <summary>
    /// Half-window size for row pre-loading around the current unit. Units can
    /// hold a whole sidra of pesukim, so the buffer stays small.
    /// </summary>
    private const int RowsBufferHalf = 3;

    /// <summary>
    /// Initializes the carousel with ALL units (lightweight metadata — rows are
    /// lazy-loaded per unit on demand). List building runs on a background
    /// thread so the UI stays responsive.
    /// </summary>
    public async Task InitializeCarouselAsync()
    {
        if (Unit == null || _masoraDataService.Units == null)
        {
            return;
        }

        var unit = Unit;
        var list = await Task.Run(() => _masoraDataService.Units.ToList());

        // Assign collection on the main thread.
        // NOTE: CarouselView resets Position to 0 when ItemsSource changes — the
        // code-behind ScrollTo(targetPos, animate:false) corrects this immediately.
        CarouselUnits = new System.Collections.ObjectModel.ObservableCollection<MasoraUnit>(list);
        CurrentCarouselUnit = unit;
    }

    /// <summary>
    /// Ensures the unit's clipped display rows are loaded (idempotent —
    /// cached on the unit object).
    /// </summary>
    public async Task EnsureRowsLoadedAsync(MasoraUnit unit)
    {
        if (unit.Rows.Count > 0)
        {
            return;
        }

        unit.Rows = await MasoraUnitText.BuildRowsAsync(
            unit,
            LoadAndCachePasukimAsync,
            FontFactor);
    }

    /// <summary>
    /// Full canonical pasukim of a perek a loaded unit covers, or null until
    /// its rows load. Recitation bounds checks (<see cref="RecitationTrack.Matches"/>)
    /// hash the whole perek — the rows' clipped pesukim can't supply it, and
    /// <c>Perek.Pasukim</c> only fills when the perek reader visits.
    /// </summary>
    public IReadOnlyList<Pasuk>? GetLoadedPasukim(int perekId) =>
        _loadedPerekPasukim.GetValueOrDefault(perekId);

    private readonly Dictionary<int, List<Pasuk>> _loadedPerekPasukim = new();

    private async Task<List<Pasuk>> LoadAndCachePasukimAsync(int perekId)
    {
        var pasukim = await _perekDataService.LoadPasukimAsync(perekId);
        _loadedPerekPasukim[perekId] = pasukim;
        return pasukim;
    }

    /// <summary>
    /// Pre-loads rows for units adjacent to the given center so the next swipe
    /// is instant. Runs on a background thread — never blocks the UI.
    /// </summary>
    public async Task PreloadAdjacentRowsAsync(int centerUnitId)
    {
        var units = _masoraDataService.Units;
        if (units == null)
        {
            return;
        }
        var index = _masoraDataService.GetUnitIndex(centerUnitId);
        if (index < 0)
        {
            return;
        }
        var start = Math.Max(0, index - RowsBufferHalf);
        var end = Math.Min(units.Count - 1, index + RowsBufferHalf);

        // Rows assignment hits bound carousel cells, so load off-thread then
        // assign on the UI context (same pattern as AssignLoadedPasukim).
        var toLoad = new List<MasoraUnit>();
        for (var i = start; i <= end; i++)
        {
            var u = units[i];
            if (u.Rows.Count == 0)
            {
                toLoad.Add(u);
            }
        }
        if (toLoad.Count == 0)
        {
            return;
        }

        // Adjacent units share boundary perakim — one task-level cache
        // serves the whole batch so each perek hits SQLite once. The
        // awaits stay sequential, so a plain Dictionary suffices. Declared
        // outside the task so its entries can join _loadedPerekPasukim on
        // the UI context: the recitation paths query canonical pasukim by
        // perek for any loaded unit, and a preloaded-only perek must not
        // come back null.
        var pasukimCache = new Dictionary<int, Task<List<Pasuk>>>();
        var loaded = await Task.Run(async () =>
        {
            Task<List<Pasuk>> LoadPasukimCached(int perekId) =>
                pasukimCache.TryGetValue(perekId, out var pending)
                    ? pending
                    : pasukimCache[perekId] = _perekDataService.LoadPasukimAsync(perekId);
            var result = new List<(MasoraUnit Unit, List<MasoraPasukRow> Rows)>();
            foreach (var u in toLoad)
            {
                var rows = await MasoraUnitText.BuildRowsAsync(u, LoadPasukimCached, FontFactor);
                result.Add((u, rows));
            }
            return result;
        });

        foreach (var (u, rows) in loaded)
        {
            if (u.Rows.Count == 0)
            {
                u.Rows = rows;
            }
        }
        foreach (var (perekId, pending) in pasukimCache)
        {
            // Every task already completed inside BuildRowsAsync.
            _loadedPerekPasukim[perekId] = await pending;
        }
    }

    /// <summary>
    /// The unit containing the last-learnt perek — the reader's resume point.
    /// Falls back to the first unit when the stored perek is unreadable.
    /// </summary>
    public async Task<int> GetInitialUnitIdAsync()
    {
        if (!_masoraDataService.IsLoaded)
        {
            await _masoraDataService.LoadAsync();
        }
        var perekId = _preferencesService.LastLearntPerek ?? 1;
        var unit = _masoraDataService.GetUnitContainingPasuk(perekId, 1);
        return unit?.UnitId ?? 1;
    }

    /// <summary>The unit whose primary range contains the given perek's first pasuk.</summary>
    public int? GetUnitIdForPerek(int perekId) =>
        _masoraDataService.GetUnitContainingPasuk(perekId, 1)?.UnitId;

    /// <summary>
    /// Ensures the service is loaded, then resolves the unit containing the
    /// given perek's first pasuk (used by <c>?perekId=</c> deep navigation).
    /// </summary>
    public async Task<int?> GetUnitIdForPerekAsync(int perekId)
    {
        if (!_masoraDataService.IsLoaded)
        {
            await _masoraDataService.LoadAsync();
        }
        return GetUnitIdForPerek(perekId);
    }

    #endregion

    #region Articles

    /// <summary>
    /// Loads articles overlapping the current unit — the union of each covered
    /// perek's articles, deduplicated by id (an article may attach to several
    /// of the unit's perakim).
    /// </summary>
    public async Task LoadArticlesAsync(MasoraUnit unit)
    {
        if (_articlesLoader == null)
        {
            Articles = new List<Article>();
            unit.ArticlesCount = 0;
            return;
        }

        var perekIds = MasoraUnitText.PerekIdsForUnit(unit);
        // Per-perek fetches run in parallel; WhenAll preserves input order,
        // so the dedup sees them exactly as the sequential loop did.
        var perPerek = await Task.WhenAll(perekIds.Select(perekId => _articlesLoader(perekId)));
        var byId = new Dictionary<int, Article>();
        foreach (var articles in perPerek)
        {
            foreach (var article in articles)
            {
                byId[article.Id] = article;
            }
        }

        if (Unit?.UnitId != unit.UnitId)
        {
            return; // Stale load — a newer unit is already on screen.
        }

        Articles = byId.Values.ToList();
        unit.ArticlesCount = Articles.Count;
    }

    #endregion
#endif

    /// <summary>Sets the current unit.</summary>
    private void SetUnit(MasoraUnit unit)
    {
        Unit = unit;
    }

    private void RefreshPreferences()
    {
        if (Math.Abs(_fontFactor - _preferencesService.PasukFontFactor) > 0.001)
        {
            FontFactor = _preferencesService.PasukFontFactor;
        }
        OnPropertyChanged(nameof(InlineCommentaryLimitMessage));
        OnPropertyChanged(nameof(InlineCommentaryLimit));
        OnPropertyChanged(nameof(PerushimSelectionStatus));
        OnPropertyChanged(nameof(PerushimLimitReached));
        OnPropertyChanged(nameof(IsQriynotEnabled));
        OnPropertyChanged(nameof(ShowHeaderPlayButton));
        if (CheckedPerushim.Count > _preferencesService.InlineCommentaryLimit)
        {
            CheckedPerushim = CheckedPerushim.Take(_preferencesService.InlineCommentaryLimit).ToList();
            if (Unit != null) { FillFilteredPerushContents(Unit); }
        }
    }
}
