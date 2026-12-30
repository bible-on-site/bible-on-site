using System.Collections.ObjectModel;
using BibleOnSite.Helpers;
using BibleOnSite.Models;
using BibleOnSite.Services;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using SQLite;

namespace BibleOnSite.ViewModels;

/// <summary>
/// ViewModel for a single Tanahpedia entry - title, entity badges, HTML body
/// and the entry's Tanah occurrences. When the requested name belongs to a
/// synonym it resolves like the website: one target navigates straight to the
/// canonical entry, several render the disambiguation chooser, none show the
/// not-found state.
/// </summary>
#pragma warning disable S2333 // CommunityToolkit.Mvvm source generators supply the other partial declaration.
public partial class TanahpediaEntryViewModel : ObservableObject
#pragma warning restore S2333
{
    private readonly ITanahpediaService _service;
    private readonly IAppNavigator _navigator;
    private readonly PerekDataService _perekData;
    private readonly IDedicationService _dedicationService;

    /// <summary>ExecuteAsync does not dedupe in-flight calls - rapid badge
    /// taps must not stack duplicate pushed pages (#2640).</summary>
    private readonly NavigationGate _navigationGate = new();

    /// <summary>A second Back trigger during an in-flight pop or absolute
    /// navigation must not consume another trail entry or page (#2640).</summary>
    private readonly NavigationGate _goBackGate = new();

    /// <summary>Person-to-person trail for in-place family-tree switches, so
    /// Back steps through prior people before leaving the page.</summary>
    private readonly Stack<string> _entryHistory = new();

    /// <summary>Every entry load owns this token — a newer load cancels the
    /// previous transport; combined with <see cref="_loadVersion"/> the
    /// latest requested entry always wins and stale writes are discarded.</summary>
    private CancellationTokenSource? _loadCts;
    private int _loadVersion;

    /// <summary>Resolved entry surfaces by requested name — a Back replay or
    /// a re-hop restores the body plus the sections its deferred loads already
    /// produced, without a network round-trip (the pushed page used to keep
    /// that resolved state alive), while not-found and disambiguation states
    /// stay uncached so they always re-resolve (#2640).</summary>
    private readonly Dictionary<string, EntrySnapshot> _entryCache = new(StringComparer.Ordinal);

    /// <summary>The entry surface as the deferred loads resolved it — the
    /// same state the pushed destination page kept underneath (#2640).</summary>
    private sealed record EntrySnapshot(
        TanahpediaEntryDetail Detail,
        TanahpediaFamilyTree? FamilyTree,
        List<TanahpediaPlaceMarker> PlaceMarkers,
        List<string> DedicationLines,
        ObservableCollection<TanahpediaOccurrenceItem> Occurrences);

    /// <summary>True while a family-tree trail is pending above the entry
    /// the page was opened with.</summary>
    public bool HasEntryHistory => _entryHistory.Count > 0;

    /// <summary>True when the latest <see cref="UniqueName"/> change replayed
    /// the entry trail via Back — a forward hop opens a new visit at the top,
    /// while a replay restores the reader's saved offset (#2640).</summary>
    public bool LastChangeWasTrailReplay { get; private set; }

    internal string? ResolvedPublicName { get; private set; }

    public TanahpediaEntryViewModel() : this(
        TanahpediaService.Instance,
        ShellAppNavigator.Instance,
        PerekDataService.Instance,
        DedicationService.Instance)
    {
    }

    public TanahpediaEntryViewModel(ITanahpediaService service, IAppNavigator navigator, PerekDataService perekData)
        : this(service, navigator, perekData, DedicationService.Instance)
    {
    }

    public TanahpediaEntryViewModel(ITanahpediaService service, IAppNavigator navigator,
        PerekDataService perekData, IDedicationService dedicationService)
    {
        _service = service;
        _navigator = navigator;
        _perekData = perekData;
        _dedicationService = dedicationService;
    }

#pragma warning disable MVVMTK0045
    /// <summary>The requested name - canonical <c>unique_name</c> or a synonym.</summary>
    [ObservableProperty]
    private string _uniqueName = string.Empty;

    [ObservableProperty]
    private bool _isLoading;

    /// <summary>Loading finished (entry, disambiguation or not-found shown).</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(ShowEntry))]
    private bool _isLoaded;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HasError))]
    private string? _errorMessage;

    [ObservableProperty]
    private string _title = string.Empty;

    [ObservableProperty]
    private string? _content;

    /// <summary>"זמן קריאה משוער: X" badge over the entry body (issue #2607); null hides it.</summary>
    [ObservableProperty]
    private string? _readingTimeBadge;

    /// <summary>0–1 word-weighted reading position over the entry body
    /// (issue #2607), bound to the page's progress bar.</summary>
    [ObservableProperty]
    private double _readingProgress;

    [ObservableProperty]
    private ObservableCollection<TanahpediaLinkedEntity> _entities = new();

    /// <summary>The entry's gallery (issue #3769) — entry-scope links first,
    /// then entity-scope links; the same merge the website renders.</summary>
    [ObservableProperty]
    private ObservableCollection<TanahpediaImageLink> _images = new();

    [ObservableProperty]
    private ObservableCollection<TanahpediaOccurrenceItem> _occurrences = new();

    /// <summary>Ambiguous-name targets - populated only in the disambiguation state.</summary>
    [ObservableProperty]
    private ObservableCollection<TanahpediaSynonymTarget> _synonymTargets = new();

    /// <summary>Family tree of the entry's PERSON entity - the source-backed
    /// relationship surface (הורים / בנות זוג / ילדים / אחים) rendered as the
    /// website's vertical card tree.</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HasFamily))]
    private TanahpediaFamilyTree? _familyTree;

    /// <summary>Map pins for the entry's PLACE entities.</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HasMap))]
    private List<TanahpediaPlaceMarker> _placeMarkers = [];

    /// <summary>Formatted dedication lines targeted at this entry's canonical id (#2731).</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HasDedications))]
    private List<string> _dedicationLines = [];

    /// <summary>True when the name resolved to several possible entries.</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(ShowEntry))]
    private bool _isDisambiguation;

    /// <summary>True when the name matches neither an entry nor any synonym.</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(ShowEntry))]
    private bool _isNotFound;
#pragma warning restore MVVMTK0045

    public bool HasError => !string.IsNullOrEmpty(ErrorMessage);
    public bool HasContent => !string.IsNullOrEmpty(Content);
    public bool HasImages => Images.Count > 0;

    internal AnalyticsScreen? DescribeAnalyticsScreen()
    {
        if (IsLoading || HasError)
        {
            return null;
        }

        var publicName = IsLoaded ? ResolvedPublicName : null;
        return AnalyticsScreens.ForPediaEntry(publicName, publicName is null ? null : Title);
    }

    /// <summary>The entry body renders as a single HtmlView — one counted
    /// child owns every stored block (issue #2607).</summary>
    private IReadOnlyList<CountedProgressRegion> _progressRegions = [];
    private int? _progressTotalWords;

    /// <summary>True when stored progress units cover the entry body — the
    /// bar stays hidden on unknown/empty metrics (issue #2607).</summary>
    public bool HasReadingProgress => _progressRegions.Count > 0;

    /// <summary>
    /// Recomputes the reading position for a scroll state (issue #2607).
    /// <paramref name="childExtents"/> carries the entry body's measured
    /// (top, bottom) in scroll-content coordinates so title/map/family-tree
    /// chrome above it never advances the bar.
    /// </summary>
    public void UpdateReadingProgress(
        double scrollY,
        double viewportHeight,
        double scrollContentHeight,
        IReadOnlyList<(double Top, double Bottom)> childExtents)
    {
        ReadingProgress = ReadingProgressEngine.Fraction(
            _progressRegions,
            _progressTotalWords,
            scrollY,
            viewportHeight,
            scrollContentHeight,
            childExtents);
    }
    public bool HasEntities => Entities.Count > 0;
    public bool HasOccurrences => Occurrences.Count > 0;
    public bool HasFamily => FamilyTree is not null;
    public bool HasMap => PlaceMarkers.Count > 0;
    public bool HasDedications => DedicationLines.Count > 0;

    /// <summary>Empty-entry notice - the website shows it only when neither
    /// content, a map nor occurrences give the page a body.</summary>
    public bool ShowNoContentNotice => !HasContent && !HasMap && !HasOccurrences;

    /// <summary>Entry body is shown - loaded and not a disambiguation/not-found state.</summary>
    public bool ShowEntry => IsLoaded && !IsDisambiguation && !IsNotFound;

    /// <summary>Expand/collapse one figure's attribution details.</summary>
    [RelayCommand]
    private static void ToggleImageAttribution(TanahpediaImageLink link)
    {
        link.IsAttributionExpanded = !link.IsAttributionExpanded;
    }

    /// <summary>Open a source/license provenance link through the same
    /// internal/external routing as article HTML links.</summary>
    [RelayCommand]
    private async Task OpenImageLinkAsync(string? url)
    {
        await AppLinkHelper.FollowHtmlLinkAsync(url, Launcher.Default, _navigator);
    }

    /// <summary>
    /// Loads the entry by name, then resolves synonyms when no canonical entry
    /// owns it - mirroring the website's slug resolution (alias → single
    /// target, ambiguous → chooser, missing → not-found).
    /// </summary>
    [RelayCommand]
    public async Task LoadAsync()
    {
        if (IsLoading || UniqueName.Length == 0)
        {
            return;
        }

        await LoadCoreAsync(BeginEntryLoad());
    }

    /// <summary>
    /// Hands the next entry load the owned cancellation token: a newer load
    /// cancels and replaces the previous one, so an in-place hop or Back also
    /// supersedes a pending initial/retry transport - not only a prior hop.
    /// </summary>
    private CancellationToken BeginEntryLoad()
    {
        _loadCts?.Cancel();
        _loadCts?.Dispose();
        var cts = _loadCts = new CancellationTokenSource();
        return cts.Token;
    }

    /// <summary>
    /// Shared load body. A newer load supersedes an in-flight one: stale
    /// responses are discarded by version and cancelled via <paramref name="ct"/>.
    /// </summary>
    private async Task LoadCoreAsync(CancellationToken ct)
    {
        var version = ++_loadVersion;
        IsLoading = true;
        ResolvedPublicName = null;
        ErrorMessage = null;
        IsNotFound = false;
        IsDisambiguation = false;

        try
        {
            if (_entryCache.TryGetValue(UniqueName, out var snapshot))
            {
                RestoreEntry(snapshot);
                return;
            }

            var detail = await _service.GetEntryDetailAsync(UniqueName, ct);
            if (version != _loadVersion)
            {
                return;
            }
            if (detail != null)
            {
                await SetEntryAsync(detail, ct);
                return;
            }

            var targets = await _service.GetSynonymTargetsAsync(UniqueName, ct);
            if (version != _loadVersion)
            {
                return;
            }
            if (targets.Count == 1)
            {
                // Plain alias - swap to the canonical entry (same UX as the
                // website's permanent redirect).
                var alias = await _service.GetEntryDetailAsync(targets[0].UniqueName, ct);
                if (version != _loadVersion)
                {
                    return;
                }
                if (alias != null)
                {
                    await SetEntryAsync(alias, ct);
                    return;
                }
            }

            if (targets.Count > 0)
            {
                ResetEntryBody();
                SynonymTargets = new ObservableCollection<TanahpediaSynonymTarget>(targets);
                IsDisambiguation = true;
                ResolvedPublicName = UniqueName;
            }
            else
            {
                ResetEntryBody();
                IsNotFound = true;
            }
            IsLoaded = true;
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            // Superseded by a newer in-place switch - the newer load owns state.
        }
        #pragma warning disable S2221 // Deliberate failure boundary: entry load failure surfaces as ErrorMessage
        catch (Exception ex) //NOSONAR — entry load failure surfaces as ErrorMessage.
        {
            #pragma warning restore S2221
            Console.Error.WriteLine($"Tanahpedia entry load failed for {UniqueName}: {ex}");
            // A superseded load's late failure must not flip the newer load's
            // state to error (#2640).
            if (version == _loadVersion)
            {
                ErrorMessage = "התוכן אינו זמין כרגע";
                // The error pane is exclusive - a failed in-place switch must not
                // leave the previous entry's content rendered underneath (#2640).
                IsLoaded = false;
            }
        }
        finally
        {
            if (version == _loadVersion)
            {
                IsLoading = false;
            }
        }
    }

    /// <summary>
    /// Rebinds this same view model to another entry in place: the previous
    /// entry's content stays under the loading overlay until the destination
    /// detail arrives, then everything swaps atomically - no page close/open
    /// transition.
    /// </summary>
    private Task SwitchToCurrentEntryAsync() => LoadCoreAsync(BeginEntryLoad());

    /// <summary>
    /// Clears the entry-body surface for a non-entry terminal state
    /// (disambiguation chooser, not-found): the toolbar title tracks the
    /// requested name and no title, entities, family tree, map or occurrence
    /// rows from a previously loaded entry may linger (#2640).
    /// </summary>
    private void ResetEntryBody()
    {
        Title = UniqueName;
        Content = null;
        ReadingTimeBadge = null;
        _progressRegions = [];
        _progressTotalWords = null;
        ReadingProgress = 0;
        OnPropertyChanged(nameof(HasReadingProgress));
        Entities = new ObservableCollection<TanahpediaLinkedEntity>();
        Images = new ObservableCollection<TanahpediaImageLink>();
        FamilyTree = null;
        PlaceMarkers = [];
        Occurrences = new ObservableCollection<TanahpediaOccurrenceItem>();
        SynonymTargets = new ObservableCollection<TanahpediaSynonymTarget>();
        DedicationLines = [];
        OnPropertyChanged(nameof(HasContent));
        OnPropertyChanged(nameof(HasEntities));
        OnPropertyChanged(nameof(HasImages));
        OnPropertyChanged(nameof(HasOccurrences));
        OnPropertyChanged(nameof(ShowNoContentNotice));
    }

    /// <summary>Binds the entry body - shared by a fresh network load and a
    /// cached-surface replay.</summary>
    private void ApplyEntryBody(TanahpediaEntryDetail detail)
    {
        ResolvedPublicName = detail.UniqueName;
        Title = detail.Title;
        Content = TanahpediaFootnotes.Normalize(detail.Content);
        ReadingTimeBadge = detail.ReadingTimeBadge;
        // The entry body renders as a single HtmlView — that one counted
        // child owns every stored block unit (issue #2607).
        _progressRegions = CountedContentUnits.Attribute([1], detail.ProgressUnits);
        _progressTotalWords = detail.ReadingMetric?.WordCount;
        ReadingProgress = 0;
        OnPropertyChanged(nameof(HasReadingProgress));
        Entities = new ObservableCollection<TanahpediaLinkedEntity>(detail.Entities);
        // Entry-scope links first, then entity-scope — the gallery merge the
        // website renders (#3769).
        var seenImageIds = new HashSet<string>(StringComparer.Ordinal);
        Images = new ObservableCollection<TanahpediaImageLink>(
            detail.Images.Concat(detail.EntityImages)
                .Where(link => seenImageIds.Add(link.Image.ImageId)));
        IsLoaded = true;
    }

    /// <summary>
    /// Replays a visited entry from its resolved snapshot - body, family tree,
    /// map pins, dedication lines and occurrence rows exactly as they loaded,
    /// with no network or local-DB dependency (#2640).
    /// </summary>
    private void RestoreEntry(EntrySnapshot snapshot)
    {
        ApplyEntryBody(snapshot.Detail);
        FamilyTree = snapshot.FamilyTree;
        PlaceMarkers = snapshot.PlaceMarkers;
        Occurrences = snapshot.Occurrences;
        DedicationLines = snapshot.DedicationLines;
        SynonymTargets = new ObservableCollection<TanahpediaSynonymTarget>();
        OnPropertyChanged(nameof(HasContent));
        OnPropertyChanged(nameof(HasEntities));
        OnPropertyChanged(nameof(HasImages));
        OnPropertyChanged(nameof(HasOccurrences));
        OnPropertyChanged(nameof(ShowNoContentNotice));
    }

    private async Task SetEntryAsync(TanahpediaEntryDetail detail, CancellationToken ct)
    {
        var version = _loadVersion;
        // The destination may lack the previous entry's deferred sections -
        // reset them with the swap so no stale tree, map or rows linger.
        FamilyTree = null;
        PlaceMarkers = [];
        Occurrences = new ObservableCollection<TanahpediaOccurrenceItem>();
        SynonymTargets = new ObservableCollection<TanahpediaSynonymTarget>();
        DedicationLines = [];

        ApplyEntryBody(detail);
        OnPropertyChanged(nameof(HasContent));
        OnPropertyChanged(nameof(HasEntities));
        OnPropertyChanged(nameof(HasImages));
        OnPropertyChanged(nameof(ShowNoContentNotice));

        await Task.WhenAll(
            LoadOccurrencesAsync(detail.Occurrences),
            LoadEntityExtrasAsync(detail, ct),
            LoadDedicationsAsync(detail.Id, ct));
        OnPropertyChanged(nameof(ShowNoContentNotice));

        // Snapshot the resolved surface for Back/re-hop replay - only while
        // this load still owns the page, so a superseded load leaves the
        // entry uncached and a revisit resolves it fresh (#2640).
        if (version == _loadVersion)
        {
            _entryCache[UniqueName] =
                new EntrySnapshot(detail, FamilyTree, PlaceMarkers, DedicationLines, Occurrences);
        }
    }

    /// <summary>
    /// Entry-scoped dedications (#2731), targeted by the canonical entry id.
    /// Best-effort secondary content: a failure drops the lines, not the page.
    /// An in-place entry hop must not show the previous entry's lines — stale
    /// responses are discarded by the entry load version.
    /// </summary>
    private async Task LoadDedicationsAsync(string entryId, CancellationToken ct)
    {
        var version = _loadVersion;
        try
        {
            var dedications = await _dedicationService.GetDedicationsAsync(
                new DedicationContext { EntryIds = [entryId] }, ct);
            if (version == _loadVersion)
            {
                DedicationLines = DedicationFormatter.FormatAll(dedications);
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            // Superseded by a newer entry load - the newer load owns state.
        }
        #pragma warning disable S2221 // Deliberate failure boundary: dedication lines are best-effort
        catch (Exception ex) //NOSONAR — dedication lines are best-effort.
        {
            #pragma warning restore S2221
            Console.Error.WriteLine($"Dedication load failed for entry {entryId}: {ex}");
            if (version == _loadVersion)
            {
                DedicationLines = [];
            }
        }
    }

    /// <summary>
    /// Loads the entity-level extras - the person family tree and the place
    /// markers - for the entry's linked entities. Both are secondary content:
    /// a failure drops the section rather than failing the page (same
    /// tolerance as occurrences and the website's try/catch around these
    /// loads).
    /// </summary>
    private async Task LoadEntityExtrasAsync(TanahpediaEntryDetail detail, CancellationToken ct)
    {
        var tasks = new List<Task>();

        var person = detail.Entities.FirstOrDefault(e => e.EntityType == "PERSON");
        if (person is not null)
        {
            tasks.Add(LoadFamilyAsync(person.EntityId, ct));
        }

        if (detail.Entities.Any(e => e.EntityType == "PLACE"))
        {
            tasks.Add(LoadMarkersAsync(detail.Id, ct));
        }

        await Task.WhenAll(tasks);
    }

    private async Task LoadFamilyAsync(string entityId, CancellationToken ct)
    {
        var version = _loadVersion;
        try
        {
            var family = await _service.GetPersonFamilyAsync(entityId, ct);
            // A superseded hop's late family section must not land on the
            // newer entry - same version guard as dedications (#2640).
            if (family is not null && version == _loadVersion)
            {
                FamilyTree = TanahpediaFamily.BuildTree(family);
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            // Superseded by a newer entry load - the newer load owns state.
        }
        #pragma warning disable S2221 // Deliberate failure boundary: family-section load is best-effort
        catch (Exception ex) //NOSONAR — family-section load is best-effort.
        {
            #pragma warning restore S2221
            Console.Error.WriteLine($"Tanahpedia family load failed for {entityId}: {ex}");
        }
    }

    private async Task LoadMarkersAsync(string entryId, CancellationToken ct)
    {
        var version = _loadVersion;
        try
        {
            var markers = await _service.GetPlaceMarkersAsync(entryId, ct);
            // A superseded hop's late map section must not land on the newer
            // entry (#2640).
            if (version == _loadVersion)
            {
                PlaceMarkers = markers ?? [];
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            // Superseded by a newer entry load - the newer load owns state.
        }
        #pragma warning disable S2221 // Deliberate failure boundary: place-marker load is best-effort
        catch (Exception ex) //NOSONAR — place-marker load is best-effort.
        {
            #pragma warning restore S2221
            Console.Error.WriteLine($"Tanahpedia place markers load failed for {entryId}: {ex}");
        }
    }

    /// <summary>
    /// Maps occurrences to display rows. Perek titles come from the local
    /// catalog; the pasuk text is loaded lazily from the bundled SQLite so the
    /// table shows a citation + verse like the website.
    /// </summary>
    private async Task LoadOccurrencesAsync(List<TanahpediaEntryOccurrence> occurrences)
    {
        var version = _loadVersion;
        try
        {
            if (!_perekData.IsLoaded)
            {
                await _perekData.LoadAsync();
            }

            var items = new List<TanahpediaOccurrenceItem>();
            var perekGroups = occurrences
                .Where(o => o.PerekId >= 1 && o.PerekId <= 929 && o.PasukNumber >= 1)
                .GroupBy(o => o.PerekId)
                .ToList();

            // One batched read for every cited perek, narrowed to the cited
            // pasuk numbers, instead of a whole-perek query per group.
            Dictionary<int, List<Pasuk>> pasukimByPerek;
            try
            {
                pasukimByPerek = await _perekData.LoadPasukimAsync(
                    perekGroups.Select(g => g.Key).ToArray(),
                    perekGroups.SelectMany(g => g.Select(o => o.PasukNumber)).Distinct().ToArray());
            }
            catch (Exception ex) when (ex is SQLiteException or IOException)
            {
                pasukimByPerek = [];
            }

            foreach (var group in perekGroups)
            {
                var source = _perekData.GetPerekSource(group.Key) ?? string.Empty;
                var pasukim = pasukimByPerek.GetValueOrDefault(group.Key) ?? [];

                // One row per pasuk - several source ranges on the same verse
                // merge into a single citation, like the website's table.
                foreach (var (pasukNumber, ranges) in TanahpediaOccurrences.GroupRanges(group))
                {
                    var pasuk = pasukim.FirstOrDefault(p => p.PasukNum == pasukNumber);
                    items.Add(new TanahpediaOccurrenceItem
                    {
                        PerekId = group.Key,
                        PasukNumber = pasukNumber,
                        Citation = $"{source} {pasukNumber.ToHebrewLetters()}".Trim(),
                        VerseText = pasuk?.Text ?? string.Empty,
                        VerseFormatted = TanahpediaOccurrences.FormatVerse(
                            pasuk, ranges, pasuk?.Text ?? string.Empty),
                        SegmentRanges = ranges,
                    });
                }
            }

            // A superseded hop's late occurrences table must not land on the
            // newer entry (#2640).
            if (version == _loadVersion)
            {
                Occurrences = new ObservableCollection<TanahpediaOccurrenceItem>(items);
                OnPropertyChanged(nameof(HasOccurrences));
            }
        }
        #pragma warning disable S2221 // Deliberate failure boundary: occurrences mapping failure drops the table, not the page
        catch (Exception ex) //NOSONAR — occurrences mapping failure drops the table, not the page.
        {
            #pragma warning restore S2221
            // Occurrences are secondary - an empty table beats a failed page.
            Console.Error.WriteLine($"Tanahpedia occurrences mapping failed: {ex}");
        }
    }

    /// <summary>
    /// Opens an entry by name (internal links, alias rows, map pins): the
    /// requested name can be canonical, a synonym or ambiguous - the load
    /// resolves all three. Rides the same in-place trail as the family-tree
    /// hop: a page push per link tap is what accumulated pages, handlers and
    /// native views until repeated navigation crashed on iOS (#2640).
    /// </summary>
    [RelayCommand]
    public async Task OpenEntryAsync(string? uniqueName)
    {
        if (string.IsNullOrEmpty(uniqueName) || uniqueName == UniqueName)
        {
            return;
        }

        await HopToEntryAsync(uniqueName);
    }

    /// <summary>
    /// Family-tree person hop: pushes the current name onto the entry trail
    /// and reloads this view model in place instead of pushing another page,
    /// which is what made person-to-person navigation visibly flicker.
    /// </summary>
    [RelayCommand]
    public async Task OpenPersonEntryAsync(string? uniqueName)
    {
        if (string.IsNullOrEmpty(uniqueName) || uniqueName == UniqueName)
        {
            return;
        }

        await HopToEntryAsync(uniqueName);
    }

    /// <summary>
    /// The shared entry hop: the current name goes onto the trail and the
    /// requested name loads in place. Back replays the trail, so entry hops
    /// keep the pushed-page history UX without stacking a page per tap - the
    /// whole entry navigation surface stays bounded to this one page (#2640).
    /// </summary>
    private async Task HopToEntryAsync(string uniqueName)
    {
        _entryHistory.Push(UniqueName);
        OnPropertyChanged(nameof(HasEntryHistory));
        LastChangeWasTrailReplay = false;
        UniqueName = uniqueName;
        await SwitchToCurrentEntryAsync();
    }

    /// <summary>Opens the category listing a linked entity belongs to.</summary>
    [RelayCommand]
    public async Task OpenEntityCategoryAsync(TanahpediaLinkedEntity? entity)
    {
        if (entity is null)
        {
            return;
        }

        var category = TanahpediaTaxonomy.Find(entity.EntityType);
        var route = $"tanahpediaCategory?key={Uri.EscapeDataString(category?.Key ?? entity.EntityType)}" +
            $"&entityType={Uri.EscapeDataString(category?.EntityType ?? entity.EntityType)}";
        if (category?.Sub is { } sub)
        {
            route += $"&sub={Uri.EscapeDataString(sub)}";
        }
        try
        {
            await _navigationGate.RunAsync(() => _navigator.GoToAsync(route));
        }
        #pragma warning disable S2221 // Deliberate failure boundary: navigation failure must not crash the caller
        catch (Exception ex) //NOSONAR — navigation failure must not crash the caller.
        {
            #pragma warning restore S2221
            Console.Error.WriteLine($"Category navigation failed for {route}: {ex}");
        }
    }

    /// <summary>
    /// Navigates back: pops the in-place person trail first (same logical
    /// history the pushed pages used to give), then leaves the page.
    /// </summary>
    [RelayCommand]
    public async Task GoBackAsync()
    {
        try
        {
            await _goBackGate.RunAsync(async () =>
            {
                if (_entryHistory.Count > 0)
                {
                    LastChangeWasTrailReplay = true;
                    UniqueName = _entryHistory.Pop();
                    OnPropertyChanged(nameof(HasEntryHistory));
                    await SwitchToCurrentEntryAsync();
                    return;
                }

                await _navigator.GoToAsync("..");
            });
        }
        #pragma warning disable S2221 // Deliberate failure boundary: navigation failure must not crash the caller
        catch (Exception ex) //NOSONAR — navigation failure must not crash the caller.
        {
            #pragma warning restore S2221
            Console.Error.WriteLine($"Back navigation failed: {ex}");
        }
    }
}

/// <summary>One row in the entry's "מופעים בתנ\"ך" table.</summary>
public class TanahpediaOccurrenceItem
{
    public int PerekId { get; init; }
    public int PasukNumber { get; init; }

    /// <summary>Source citation, e.g. "שופטים טז ג".</summary>
    public string Citation { get; init; } = string.Empty;

    /// <summary>The pasuk text for context; empty when unavailable.</summary>
    public string VerseText { get; init; } = string.Empty;

    /// <summary>The pasuk rendered with its cited segments bold (the website's
    /// strong-occurrence rendering); falls back to <see cref="VerseText"/>.</summary>
    public FormattedString? VerseFormatted { get; init; }

    /// <summary>
    /// The merged 0-based segment ranges cited on this pasuk - preserved for
    /// the reader navigation (pasuk-level anchoring, same as the website's
    /// <c>#pasuk-N</c> anchor).
    /// </summary>
    public IReadOnlyList<(int? Start, int? End)> SegmentRanges { get; init; } = [];
}
