namespace BibleOnSite.Pages;

using BibleOnSite.Behaviors;
using BibleOnSite.Controls;
using BibleOnSite.Helpers;
using BibleOnSite.Models;
using BibleOnSite.Services;
using BibleOnSite.ViewModels;

/// <summary>
/// Page for displaying a Perek (chapter) with its pasukim (verses).
/// </summary>
public partial class PerekPage : ContentPage, IQueryAttributable, IAnalyticsScreenName
{
    private readonly PerekViewModel _viewModel;
    private bool _isLoading;

    // Resolved once for the fresh load; a retry must aim at the same perek
    // even though GetInitialPerekId consumes its one-shot request sources.
    // Cleared by ApplyQueryAttributes when a genuinely new navigation request
    // arrives, so the new target supersedes a previously failed one.
    private int? _initialPerekId;

    // Generation counter: each app-link request supersedes any earlier one
    // still waiting for the initial load.
    private long _appLinkGeneration;

    // Article from a cold-start app link, opened after the initial load.
    private int? _pendingArticleId;
    private int _pressedPasukNum = -1;
    private CancellationTokenSource? _longPressTokenSource;
    private readonly ReaderGestureTiming _gestureTiming = new();
    private readonly Dictionary<CollectionView, NativeObserverLease> _readerEndLayoutObservers = new();
    private static readonly IReadOnlyDictionary<int, double> NoPerushBlockFractions =
        new Dictionary<int, double>();
    private CollectionView? _lastProgressList;
    private PasukDisplayItem? _lastProgressAnchorItem;
    private ReaderCellBorder? _progressMeasureRow;

    // Articles view state is owned by the shared reader chrome (#2573).
    private ReaderChrome _chrome = null!;

    // Native safe-area + Back plumbing is owned by the shared platform
    // chrome coordinator (#2573).
    private ReaderPlatformChrome _platformChrome = null!;

    // Font/theme/notes availability sync is owned by the shared display-sync
    // coordinator (#2573).
    private ReaderDisplaySync _displaySync = null!;

    // The programmatic-scroll guard, rotation resnap and Android swipe settle
    // are owned by the shared carousel coordinator (#2573).
    private ReaderCarousel _carousel = null!;

    /// <summary>
    /// Returns true if the user is currently scrolling or just finished scrolling.
    /// Used by LongPressBehavior to prevent false triggers during scroll.
    /// </summary>
    public bool IsScrolling => _gestureTiming.IsScrolling;

    public PerekPage()
    {
        DebugLog.Write("[Startup] PerekPage InitializeComponent");
        InitializeComponent();
        DebugLog.Write("[Startup] PerekPage binding context");
        _viewModel = new PerekViewModel();
        BindingContext = _viewModel;
        SetupReaderChrome();
        DebugLog.Write("[Startup] PerekPage resources and navigation");
        SubscribeViewModelChanges();
        SetupDisplaySync();
        SetupCarousel();
        SetupCarouselNavigation();
        SubscribeAppLinks();
        SetupPlatformChrome();
        ConfigureHomeUxPreview();
        DebugLog.Write("[Startup] PerekPage constructed");
    }

    public PerekPage(PerekViewModel viewModel)
    {
        InitializeComponent();
        _viewModel = viewModel;
        BindingContext = _viewModel;
        SetupReaderChrome();
        SubscribeViewModelChanges();
        SetupDisplaySync();
        SetupCarousel();
        SetupCarouselNavigation();
        SubscribeAppLinks();
        SetupPlatformChrome();
        ConfigureHomeUxPreview();
    }

    /// <summary>
    /// Wires the platform chrome every reader shares (#2573) — iOS safe-area
    /// and edge-back history, Android predictive-Back registration, and the
    /// capsule's enabled-state provider — through the one coordinator. Only
    /// the division plugs differ: which transient surfaces consume Back and
    /// what Back does to them.
    /// </summary>
    private void SetupPlatformChrome()
    {
        _platformChrome = new ReaderPlatformChrome(
            new ReaderPlatformChromeSurfaces
            {
                Page = this,
                Root = MainGrid,
                NavigationBar = NormalNavigationBar,
                BottomBar = BottomBar,
                FanMenu = FanMenu,
                Carousel = PerekCarousel,
                BackSensitiveOverlays = [ReaderMenuOverlay, ExitFullScreenButton],
                SearchSurface = ChapterSearch,
                SelectionSurface = SelectionBar,
                PerushimSheet = PerushimPanel,
                StatusBarColorSource = ReaderToolbar,
            },
            new ReaderPlatformChromeActions
            {
                OwnsReturnSurface = OwnsReaderReturnSurface,
                TryHandleBack = TryHandleReaderBack,
            });
    }

    /// <summary>
    /// Wires the shared reader chrome — bottom bar, perushim sheet, articles
    /// view, fullscreen and fan prev/next refresh plus picker cleanup —
    /// through the one coordinator every reader page uses (#2573). Only the
    /// division adapters differ: perek ids, perek articles, perek navigation.
    /// </summary>
    private void SetupReaderChrome()
    {
        _chrome = new ReaderChrome(
            new ReaderChromeSurfaces
            {
                BottomBar = BottomBar,
                PerushimSheet = PerushimPanel,
                FanMenu = FanMenu,
                PreviousSatellite = PrevPerekButton,
                NextSatellite = NextPerekButton,
                ExitFullscreenButton = ExitFullScreenButton,
                ArticlesView = ArticlesCollection,
                ReaderContent = PerekCarousel,
                // The ⋮ menu follows the articles/text swap — articles show
                // only הסתר שם השם (#3401).
                MenuPanel = ReaderMenuOverlay,
                // The perek/commentary hairlines ride the reading content — the
                // swap hides the layer while the articles view is up (#3364).
                ReadingProgressIndicator = ReadingProgressLayer,
                Toolbar = ReaderToolbar,
                Host = MainGrid,
                ContentArea = ContentArea,
            },
            new ReaderChromeActions
            {
                ReloadArticlesAsync = () => { LoadArticles(); return Task.CompletedTask; },
                CurrentUnit = () => _viewModel.Perek,
                OpenNavigationAsync = () => { PerekPickerPopup.Show(_viewModel.PerekId); return Task.CompletedTask; },
                SelectArticle = id => _viewModel.SelectedArticleId = id,
                CanGoPrevious = () => _viewModel.CanGoToPreviousPerek,
                CanGoNext = () => _viewModel.CanGoToNextPerek,
                IsSelectableUnit = perekId => perekId is >= 1 and <= 929,
                CurrentUnitId = () => _viewModel.PerekId,
                NavigateToUnitAsync = perekId => _viewModel.NavigateToPerekAsync(perekId),
                TryNavigateUnit = ((IWindowsUnitNavSurface)this).TryNavigateUnit,
                FullscreenStateChanged = OnReaderFullscreenStateChanged,
                ArticlesVisibilityChanged = _ => SetAnalyticsScreenForPerek(),
            });
    }

    /// <summary>
    /// Perek extras after a fullscreen transition: the search surface closes on
    /// entry, the reader keeps no native Back affordance, and Android's
    /// predictive-Back callback re-evaluates its overlays.
    /// </summary>
    private void OnReaderFullscreenStateChanged(bool isFullScreen)
    {
        if (isFullScreen)
        {
            ChapterSearch.Close();
        }
        else if (Config.HomeUxPreview.Enabled)
        {
            RevealHomeUxControls();
        }
        Shell.SetNavBarIsVisible(this, false);
        _platformChrome.RefreshNativeBack();
        // The bottom chrome is an overlay, so hiding or restoring it does not
        // relayout the scroller. Re-measure the final reading row against the
        // newly unobstructed viewport instead of waiting for another scroll.
        Dispatcher.Dispatch(RefreshCurrentReadingProgressMeasurement);
    }

    /// <summary>
    /// Wires the shared display-sync coordinator (#2573) — font resources,
    /// theme refresh of the realized pesukim and notes-materialization
    /// re-check — through the one implementation every reader page uses. Only
    /// the division plugs differ: which pasuk list is loaded, the focused-pasuk
    /// extras, and the perek notes reload.
    /// </summary>
    private void SetupDisplaySync()
    {
        _displaySync = new ReaderDisplaySync(
            new ReaderDisplaySyncSurfaces
            {
                Page = this,
                Notes = PerushimNotesService.Instance,
                Preferences = PreferencesService.Instance,
            },
            new ReaderDisplaySyncActions
            {
                LoadedPasukim = () => _viewModel.CarouselPerakim
                    .SelectMany(perek => perek.Pasukim ?? Enumerable.Empty<Pasuk>()),
                AfterThemeRefresh = () =>
                {
                    if (_focusedPasuk != null)
                    {
                        _focusedPasuk.RefreshForThemeChange();
                        RefreshFocusedRecitation();
                    }
                },
                NotesAvailable = () => _viewModel.PerushimNotesAvailable,
                NotesPending = () => _viewModel.PerushimNotesPending,
                ReloadNotesAsync = () => _viewModel.LoadPerushimAsync(_viewModel.PerekId),
            });
    }

    /// <summary>
    /// Wires the shared carousel coordinator (#2573) — programmatic-scroll
    /// guard, rotation resnap and the Android swipe settle — through the one
    /// implementation every reader page uses. Only the division plugs differ:
    /// the suppression extras (articles/focused pasuk/search) and the
    /// perek-typed long-press arming.
    /// </summary>
    private void SetupCarousel()
    {
        _carousel = new ReaderCarousel(
            new ReaderCarouselSurfaces
            {
                Carousel = PerekCarousel,
                LoadingOverlay = CarouselLoadingOverlay,
                FanMenu = FanMenu,
                SwipeExcluded = [BottomBar, PerushimPanel, ExitFullScreenButton, PerekPickerPopup],
                PressExcluded = [FanMenu.ToggleButton, SelectionBar],
            },
            new ReaderCarouselActions
            {
                CurrentPosition = () => _viewModel.CarouselPosition,
                ItemCount = () => _viewModel.CarouselPerakim.Count,
                IsLoading = () => _isLoading,
                IsSwipeSuppressed = () => _chrome.IsShowingArticles || _chrome.IsReaderModeTransitioning
                    || _focusedPasuk != null || ChapterSearch.IsSearchOpen
                    || PerushimPanel.IsOpen || ReaderMenuOverlay.IsVisible,
#if ANDROID
                ArmUnreceivedPress = (x, y) => LongPressBehavior.BeginUnreceivedPress(x, y, _viewModel.Perek),
                ReadingDragChanged = OnHomeUxReadingDragChanged,
#endif
            });
    }

    /// <summary>
    /// Subscribes to ViewModel.NavigationRequested so that programmatic
    /// navigation (prev/next/today/picker) jumps the CarouselView instantly
    /// instead of animating through every intermediate position (which would
    /// cascade OnCarouselItemChanged). The guarded scroll itself is the shared
    /// carousel coordinator's (#2573); the perek id to index mapping is the
    /// division adapter.
    /// </summary>
    private void SetupCarouselNavigation()
    {
        InitializeSearchHeader();
        ChapterSearch.SearchOpenChanged += OnChapterSearchOpenChanged;
        ChapterSearch.SetSource(_viewModel.Source);
        _viewModel.PropertyChanged += (_, e) =>
        {
            if (e.PropertyName == nameof(PerekViewModel.Source))
            {
                ChapterSearch.SetSource(_viewModel.Source);
            }
        };
        _viewModel.NavigationRequested += (_, perekId) =>
        {
            ResetRecitationSession();
            _carousel.ScrollToUnit(perekId - 1);

            // Post-navigation housekeeping (ViewModel state is already set by
            // NavigateToPerekAsync before this event fires, including perushim)
            UpdateSelectionBar();
            SetAnalyticsScreenForPerek();
            _chrome.RefreshPrevNext();

            UpdateArticlesCount();
            _ = _viewModel.PreloadAdjacentPasukimAsync(perekId);
        };
    }

    private void SubscribeViewModelChanges()
    {
        _viewModel.PropertyChanged += (_, e) =>
        {
            // When perek changes via prev/next, refresh articles, badge, and nav button visuals
            if (e.PropertyName == nameof(PerekViewModel.Perek) || e.PropertyName == "Perek")
            {
                MainThread.BeginInvokeOnMainThread(() =>
                {
                    UpdateArticlesCount();
                    if (_chrome.IsShowingArticles)
                    {
                        LoadArticles();
                    }
                    _chrome.RefreshPrevNext();
                });
            }
        };
    }

    protected override void OnDisappearing()
    {
#if MACCATALYST
        ClearMacSearchVerseAnchor();
#endif
        FinishSearchIntroduction();
        _platformChrome.Disappearing();
        _carousel.Disappearing();
        if (!_preserveSearchOnDisappear)
        {
            ChapterSearch.Close();
        }
        ResetRecitationSession();
        PreferencesService.Instance.PreferencesChanged -= OnRecitationPreferencesChanged;
        RecitationService.Instance.Changed -= OnRecitationPackageChanged;
        RecitationService.Instance.PlaybackStopRequested -= OnPlaybackStopRequested;
        StarterService.Instance.StarterDataChanged -= OnStarterDataChanged;
        base.OnDisappearing();
    }

    /// <summary>
    /// Tracks scroll events to prevent long-press during scroll, and feeds the
    /// stored-metric reading position (issue #2607).
    /// </summary>
    private void OnPasukimScrolled(object? sender, ItemsViewScrolledEventArgs e)
    {
#if MACCATALYST
        if (sender is CollectionView { BindingContext: Perek current } list
            && current.PerekId == _viewModel.PerekId
            && SearchMatchLanding.GetNativeReaderCollection(list) is { } nativeList
            && (nativeList.Dragging || nativeList.Decelerating))
        {
            ClearMacSearchVerseAnchor();
        }
#endif
        if (sender is CollectionView readingList)
        {
            UpdateHomeUxScroll(readingList, e.VerticalDelta);
        }
        _doubleTap.Reset();
        _gestureTiming.NoteScroll();
        _longPressTokenSource?.Cancel();
        _pressedPasukNum = -1;
#if !ANDROID
        // Android cancels the active press once its own touch moves beyond slop.
        // A scroll event from a previous fling must not cancel a new hold, and
        // walking every verse behavior on every scroll frame causes jank.
        LongPressBehavior.CancelAllPending();
#endif
        UpdateReadingProgress(sender as CollectionView, e);
    }

    /// <summary>
    /// Maps the virtualized list's item indices onto the stored pasuk metrics:
    /// the first visible pasuk anchors the reading position, and the content
    /// end inside the viewport reads as complete — the app granularity of the
    /// web engine's anchor rule (issue #2607).
    /// </summary>
    private void UpdateReadingProgress(CollectionView? list, ItemsViewScrolledEventArgs e)
    {
        if (list?.ItemsSource is not IReadOnlyList<PasukDisplayItem> items || items.Count == 0)
        {
            return;
        }
        if (list.BindingContext is Perek perek && perek.PerekId != _viewModel.PerekId)
        {
            return;
        }
        // Virtualized Android lists can transiently report -1 while their
        // adapter is being replaced. Treating that as pasuk 0 would erase the
        // reader's real anchor; a genuine scroll back to the top still arrives
        // as index 0 after the adapter settles.
        if (e.FirstVisibleItemIndex < 0)
        {
            return;
        }
        var anchorIndex = Math.Min(e.FirstVisibleItemIndex, items.Count - 1);
        // The item index can only gate the expensive realized-row lookup: it
        // cannot distinguish a partially visible final row from a fully read
        // one. Completion itself is the native row edge inside the viewport
        // left unobstructed by the dock, so the blank footer never counts as
        // unread reading content.
        var contentEndVisible = e.LastVisibleItemIndex >= items.Count - 1 &&
            MeasureReadingContentEnd(list) == true;
        PublishReadingProgress(list, items[anchorIndex], contentEndVisible);
    }

    /// <summary>
    /// Measures completion at the end of the last reading row, not at the end
    /// of the blank footer that merely keeps that row clear of the floating
    /// dock. An unrealized final row cannot be visible and therefore cannot
    /// complete the reading axes.
    /// </summary>
    private bool? MeasureReadingContentEnd(CollectionView list)
    {
        if (!list.IsVisible || list.Handler is null || list.Height <= 0 ||
            list.ItemsSource is not IReadOnlyList<PasukDisplayItem> items || items.Count == 0)
        {
            return null;
        }

        var finalRow = FindPasukRow(list, items[^1]);
        return finalRow is null
            ? false
            : ReaderScrollMetrics.IsElementEndVisibleAtViewportBottom(list, finalRow, BottomBar) ?? false;
    }

    private static ReaderCellBorder? FindPasukRow(CollectionView list, PasukDisplayItem item) =>
        list.GetVisualTreeDescendants()
            .OfType<ReaderCellBorder>()
            .FirstOrDefault(row => row.BindingContext == item);

    private void PublishReadingProgress(CollectionView list, PasukDisplayItem anchorItem,
        bool contentEndVisible)
    {
        _lastProgressList = list;
        _lastProgressAnchorItem = anchorItem;
        _viewModel.UpdateReadingProgress(anchorItem.PasukNum, contentEndVisible,
            MeasurePerushBlockFractions(list, anchorItem));
    }

    /// <summary>
    /// Measures only the rendered commentary blocks inside the anchor row.
    /// Row lookup is cached while virtualization keeps the same binding, so a
    /// scroll frame does not walk the realized row tree; an unrealized,
    /// recycled or still-empty block simply contributes no interpolation.
    /// </summary>
    private IReadOnlyDictionary<int, double> MeasurePerushBlockFractions(
        CollectionView list, PasukDisplayItem anchorItem)
    {
        if (!anchorItem.IsLastCopy || anchorItem.PerushNotes.Count == 0)
        {
            return NoPerushBlockFractions;
        }
        if (_progressMeasureRow?.BindingContext is not PasukDisplayItem boundItem ||
            boundItem != anchorItem)
        {
            _progressMeasureRow = FindPasukRow(list, anchorItem);
        }
        if (_progressMeasureRow is null)
        {
            return NoPerushBlockFractions;
        }

        var fractions = new Dictionary<int, double>();
        foreach (var htmlView in _progressMeasureRow.GetVisualTreeDescendants().OfType<HtmlView>())
        {
            if (htmlView.BindingContext is not PerushNoteDisplay display ||
                !anchorItem.PerushNotes.Contains(display))
            {
                continue;
            }
            if (ReaderScrollMetrics.ElementPassedFractionAtViewportTop(list, htmlView) is { } fraction)
            {
                fractions[display.PerushId] = fraction;
            }
        }
        return fractions;
    }

    private void ApplyReadingProgressMeasurement(CollectionView? list, bool contentEndVisible)
    {
        var anchorCandidate = _lastProgressAnchorItem;
        // Converter cache eviction/rebuild creates replacement item objects
        // even when every pasuk number is unchanged. Row realization and
        // pasuk measurement are reference-based, so re-resolve the same
        // logical display row before republishing its anchor. A rebuild in
        // flight can lack every matching row for one pass; that must not
        // erase the cached logical anchor permanently.
        if (list?.ItemsSource is IEnumerable<PasukDisplayItem> displayItems &&
            ReadingProgressAnchorResolver.ResolvePasukDisplayAnchor(
                anchorCandidate, displayItems) is { } resolvedAnchor)
        {
            _lastProgressAnchorItem = resolvedAnchor;
            anchorCandidate = resolvedAnchor;
        }
        if (list?.BindingContext is Perek perek && perek.PerekId == _viewModel.PerekId &&
            list == _lastProgressList &&
            anchorCandidate is { } anchorItem &&
            anchorItem.Pasuk.PerekId == perek.PerekId)
        {
            PublishReadingProgress(list, anchorItem, contentEndVisible);
            return;
        }
        _viewModel.RefreshReadingProgressContentEnd(contentEndVisible);
    }

    /// <summary>
    /// Re-reads the final row's native bottom edge after any row layout change.
    /// This covers short chapters and commentary growth without adding a
    /// scroll listener per row.
    /// </summary>
    private void OnPasukRowLoaded(object? sender, EventArgs e)
    {
        if (sender is VisualElement row)
        {
            QueuePasukRowEndMeasurement(row);
        }
    }

    private void OnPasukRowSizeChanged(object? sender, EventArgs e)
    {
        if (sender is VisualElement row)
        {
            QueuePasukRowEndMeasurement(row);
        }
    }

    private void QueuePasukRowEndMeasurement(VisualElement row)
    {
        // Rows inside the Android/iOS virtualizers do not reliably expose the
        // managed CollectionView as a logical/visual parent. Resolve the active
        // surface from the reader carousel instead, and re-read on the next UI
        // turn because row load/resize is raised while the platform row is
        // still being attached.
        Dispatcher.Dispatch(() =>
        {
            if (row.BindingContext is not PasukDisplayItem current ||
                current.Pasuk.PerekId != _viewModel.PerekId)
            {
                return;
            }
            var list = CurrentReadingList(current.Pasuk.PerekId);
            if (list is not null && MeasureReadingContentEnd(list) is { } contentEndVisible)
            {
                ApplyReadingProgressMeasurement(list, contentEndVisible);
            }
        });
    }

    private void RefreshCurrentReadingProgressMeasurement()
    {
        if (_viewModel.IsTikkunKorimEnabled)
        {
            if (CurrentTikkunScroll(_viewModel.PerekId) is { } tikkunScroll)
            {
                UpdateTikkunReadingProgress(tikkunScroll, tikkunScroll.ScrollY);
            }
            return;
        }

        var list = CurrentReadingList(_viewModel.PerekId);
        if (list is not null && MeasureReadingContentEnd(list) is { } contentEndVisible)
        {
            ApplyReadingProgressMeasurement(list, contentEndVisible);
        }
    }

    private ScrollView? CurrentTikkunScroll(int perekId) =>
        PerekCarousel.GetVisualTreeDescendants()
            .OfType<ScrollView>()
            .FirstOrDefault(scrollView => scrollView.AutomationId == "TikkunScrollView" &&
                scrollView.BindingContext is Perek perek && perek.PerekId == perekId);

    private CollectionView? CurrentReadingList(int perekId) =>
        IsReadingListForPerek(_lastProgressList, perekId)
            ? _lastProgressList
            : PerekCarousel.GetVisualTreeDescendants()
                .OfType<CollectionView>()
                .FirstOrDefault(list => IsReadingListForPerek(list, perekId));

    private static bool IsReadingListForPerek(CollectionView? list, int perekId) =>
        list?.BindingContext is Perek perek && perek.PerekId == perekId;

    protected override async void OnAppearing()
    {
        DebugLog.Write("[Startup] PerekPage appearing");
        base.OnAppearing();
        _platformChrome.Appearing();
        _carousel.Appearing();
        StarterService.Instance.StarterDataChanged += OnStarterDataChanged;
        SubscribeRecitation();
        await InitializeRecitationAsync();
        DebugLog.Write("[Startup] PerekPage recitation initialized");
        // If no perek is loaded, load perek based on preference (today's or last learnt)
        if (_viewModel.Perek == null && !_isLoading)
        {
            _isLoading = true;
            try
            {
                await LoadInitialPerekAsync();
            }
            catch (Exception ex) //NOSONAR — failure boundary: any load failure lands on the retryable error panel instead of crashing the reader.
            {
                // A load that cannot complete surfaces a retryable error instead
                // of leaving the spinner up forever (issue #2084) — unless a
                // newer navigation already put a perek on screen, in which case
                // this failure is stale and must not cover it.
                Console.Error.WriteLine($"Failed to load perek: {ex}");
                if (_viewModel.Perek == null)
                {
                    CarouselLoadingOverlay.ShowError(ex);
                }
                else
                {
                    CarouselLoadingOverlay.Hide();
                }
            }
            finally
            {
                _isLoading = false;
                _carousel.ConsumePendingResnap();
#if MACCATALYST
                await RestoreMacSearchVerseAfterResizeAsync();
#endif
            }
        }
        else if (_viewModel.PerekId > 0 && !_isLoading)
        {
            // An already-running reader may still get a ?perekId= query
            // (e.g. a calendar day tap): honor it like a fresh load.
            if (_pendingPerekId is int pendingPerek &&
                pendingPerek != _viewModel.PerekId)
            {
                _pendingPerekId = null;
                await _viewModel.NavigateToPerekAsync(pendingPerek);
            }
            else
            {
                _pendingPerekId = null;
            }
            // Perushim may have been installed (downloaded in Preferences) or cleared by the OS
            // since this page last appeared. Re-check and reload so they show without an app restart.
            await _displaySync.RefreshNotesIfAvailabilityChangedAsync();
            StartSearchIntroduction();
        }
        // Cold-start main-thread work is done — release the deferred e2e
        // search-index warmup so it cannot starve the accessibility snapshot.
        Services.SearchIndexService.NotifyStartupSettled();
#if E2E_COVERAGE
        // Keep the pre-weave assembly free of recorder references: AltCover
        // treats their strong-name token as an already-instrumented marker.
        AppContext.SetSwitch("BibleOnSite.E2eCoverage.StartupReady", true);
#endif
        _platformChrome.ScheduleHistoryRefresh();
    }

    private void OnReaderListLoaded(object? sender, EventArgs e)
    {
        // Android is still walking its child array during Loaded. Reparenting
        // the chapter header here synchronously corrupts that attachment pass.
        if (sender is CollectionView list && Config.HomeUxPreview.Enabled)
        {
            Dispatcher.Dispatch(() => ConfigureHomeUxReadingSurface(list));
        }
        if (sender is CollectionView progressList)
        {
            AttachReaderEndLayoutObserver(progressList);
            // A non-scrollable chapter never emits a scroll tick. Re-read the
            // native end edge once this direct surface finishes its first
            // layout; the helper drops the call if recycling rebinds it first.
            Dispatcher.Dispatch(() => RefreshReadingProgressSurface(progressList));
        }
        _platformChrome.ReaderSurfaceRealized();
    }

    private void AttachReaderEndLayoutObserver(CollectionView list)
    {
        if (!_readerEndLayoutObservers.TryGetValue(list, out var lease))
        {
            lease = new NativeObserverLease(
                () => ReaderScrollMetrics.ContentEndLayoutTarget(list),
                () => ReaderScrollMetrics.ObserveContentEndLayout(
                    list,
                    () => MeasureReadingContentEnd(list),
                    contentEndVisible =>
                    {
                        Dispatcher.Dispatch(() =>
                        {
                            if (list.BindingContext is Perek perek && perek.PerekId == _viewModel.PerekId)
                            {
                                ApplyReadingProgressMeasurement(list, contentEndVisible);
                            }
                        });
                    }));
            _readerEndLayoutObservers[list] = lease;
            list.HandlerChanged += OnReaderEndLayoutHandlerChanged;
            list.SizeChanged += OnReaderEndLayoutSizeChanged;
        }
        lease.EnsureAttached();
    }

    private void OnReaderEndLayoutHandlerChanged(object? sender, EventArgs e)
    {
        RearmReaderEndLayoutObserver(sender);
        // Handler attachment can precede the platform template pass that
        // realizes the scroll child. Retry on the next UI turn; the lease is
        // unlatched until that exact native object exists.
        Dispatcher.Dispatch(() => RearmReaderEndLayoutObserver(sender));
    }

    private void OnReaderEndLayoutSizeChanged(object? sender, EventArgs e)
    {
        RearmReaderEndLayoutObserver(sender);
        // Template children are often recreated in the layout pass that the
        // size change initiates, after this event. Re-resolve once that pass
        // has had its turn; the lease no-ops while the target is unchanged.
        Dispatcher.Dispatch(() => RearmReaderEndLayoutObserver(sender));
    }

    private void RearmReaderEndLayoutObserver(object? sender)
    {
        if (sender is CollectionView list && _readerEndLayoutObservers.TryGetValue(list, out var lease))
        {
            lease.EnsureAttached();
        }
    }

    private void OnReaderListUnloaded(object? sender, EventArgs e)
    {
        if (sender is CollectionView list && _readerEndLayoutObservers.Remove(list, out var observer))
        {
            list.HandlerChanged -= OnReaderEndLayoutHandlerChanged;
            list.SizeChanged -= OnReaderEndLayoutSizeChanged;
            observer.Dispose();
        }
    }

    private void RefreshReadingProgressSurface(CollectionView list)
    {
        if (list.BindingContext is not Perek perek || perek.PerekId != _viewModel.PerekId)
        {
            return;
        }
        if (MeasureReadingContentEnd(list) is { } contentEndVisible)
        {
            ApplyReadingProgressMeasurement(list, contentEndVisible);
        }
    }

    /// <summary>
    /// Runs the full first-load sequence for this reader: resolve the perek to
    /// open, wait out the bounded ViewModel load, snap the carousel, then apply
    /// the search-reader landing. Throws whatever the load throws — the caller
    /// turns that into the retryable error overlay.
    /// </summary>
    private async Task LoadInitialPerekAsync()
    {
        _initialPerekId ??= GetInitialPerekId();
        var perekId = _initialPerekId.Value;
        DebugLog.Write($"[PerekLoad] fresh load start perekId={perekId}");
        CarouselLoadingOverlay.ShowLoading();

        // Guard: ignore OnCarouselItemChanged during initial load.
        // The CarouselView fires spurious CurrentItemChanged events when it
        // first receives its ItemsSource, which would reset state.
        _carousel.IsInitializing = true;
        long? loadStamp;
        try
        {
            loadStamp = await _viewModel.LoadByPerekIdAsync(perekId);
            if (loadStamp is null)
            {
                // A newer load or navigation superseded this one mid-flight —
                // it owns the reader now, so skip the scroll and landing below.
                return;
            }

            // CarouselView resets Position to 0 when ItemsSource changes.
            // Force it to the correct position without animation.
            var targetPos = _viewModel.PerekId - 1;
            DebugLog.Write("[PerekLoad] stage=initial-scroll-start");
            PerekCarousel.ScrollTo(targetPos, animate: false);
            DebugLog.Write("[PerekLoad] stage=initial-scroll-complete");

            // Yield so the CarouselView processes the scroll + layout pass.
            DebugLog.Write("[PerekLoad] stage=initial-layout-yield");
            await Task.Delay(50);
            DebugLog.Write("[PerekLoad] stage=initial-layout-resumed");

            // A navigation during layout owns the reader now. Check before
            // writing the carousel position as well as the search landing.
            if (_viewModel.ReaderLoadStamp != loadStamp)
            {
                return;
            }

            // Sync the ViewModel position (two-way binding may lag)
            DebugLog.Write("[PerekLoad] stage=initial-position-start");
            _viewModel.CarouselPosition = targetPos;
            DebugLog.Write("[PerekLoad] stage=initial-position-complete");
        }
        finally
        {
            _carousel.IsInitializing = false;
        }

        DebugLog.Write("[PerekLoad] stage=initial-overlay-hide-start");
        CarouselLoadingOverlay.Hide();
        DebugLog.Write("[PerekLoad] stage=initial-overlay-hide-complete");
        // Windows: a carousel realized mid Shell push can keep its items panel
        // anchored at a stale offset — re-anchor natively once settled.
        DebugLog.Write("[PerekLoad] stage=initial-resnap-start");
        _carousel.ResnapAfterLoad(_searchReaderResult != null);
        DebugLog.Write("[PerekLoad] stage=initial-resnap-complete");

        DebugLog.Write("[PerekLoad] stage=initial-search-landing-start");
        await ApplySearchReaderLocationAsync();
        DebugLog.Write("[PerekLoad] stage=initial-search-landing-complete");
        // A pre-realized תיקון page may have measured while another carousel
        // item owned the reader. Re-read the active surface now that the load
        // landed; a not-yet-realized surface still reports through Loaded or
        // SizeChanged when it appears.
        Dispatcher.Dispatch(RefreshCurrentReadingProgressMeasurement);
        // The initial visit's screen_view: NavigatedTo fired before the perek
        // resolved, so the resolved-identity emit lives here (#3378).
        SetAnalyticsScreenForPerek();
        _ = _viewModel.PreloadAdjacentPasukimAsync(_viewModel.PerekId);
        StartSearchIntroduction();

        UpdateArticlesCount();

        // A cold-start link may also carry an article to open.
        if (_pendingArticleId is int pendingArticleId)
        {
            _pendingArticleId = null;
            await ShellAppNavigator.Instance.GoToAsync($"articleDetail?articleId={pendingArticleId}");
        }
    }

    /// <summary>
    /// A starter snapshot can arrive after the reader already opened. Refresh
    /// the badge and, when the articles tab is visible, rebuild its list on
    /// the UI thread instead of leaving the cold-start empty state (#3886).
    /// </summary>
    private void OnStarterDataChanged(object? sender, EventArgs e) =>
        MainThread.BeginInvokeOnMainThread(() =>
        {
            UpdateArticlesCount();
            if (_chrome.IsShowingArticles)
            {
                LoadArticles();
            }
        });

    /// <summary>
    /// Updates the articles count badge for the current perek from the
    /// StarterService startup counters — a swipe never issues a network request
    /// just to redraw the badge.
    /// </summary>
    private void UpdateArticlesCount()
    {
        try
        {
            BottomBar.ArticlesBadgeCount =
                StarterService.Instance.GetDailyPerekArticlesCount(_viewModel.PerekId, _dailyDateNum);
        }
        #pragma warning disable S2221 // Deliberate failure boundary: articles-count badge degrades to hidden
        catch (Exception ex) //NOSONAR — articles-count badge degrades to hidden.
        {
            #pragma warning restore S2221
            Console.Error.WriteLine($"Error updating articles count: {ex.Message}");
            BottomBar.ArticlesBadgeCount = 0;
        }
    }

    /// <summary>Retry button on the load-failure overlay — re-runs the full fresh load.</summary>
    private async void OnPerekLoadRetryClicked(object? sender, EventArgs e)
    {
        if (_isLoading)
        {
            return;
        }

        _isLoading = true;
        try
        {
            await LoadInitialPerekAsync();
        }
        catch (Exception ex) //NOSONAR — failure boundary: a failed retry must land back on the retryable error panel, not crash the reader.
        {
            Console.Error.WriteLine($"Perek load retry failed: {ex}");
            // Same staleness rule as the initial load: a navigation that
            // succeeded meanwhile owns the reader now.
            if (_viewModel.Perek == null)
            {
                CarouselLoadingOverlay.ShowError(ex);
            }
            else
            {
                CarouselLoadingOverlay.Hide();
            }
        }
        finally
        {
            _isLoading = false;
            _carousel.ConsumePendingResnap();
#if MACCATALYST
            await RestoreMacSearchVerseAfterResizeAsync();
#endif
        }
    }

    /// <summary>
    /// An app link that arrived while the reader was open (warm link), or while
    /// a flyout page was on top. Pops back to the reader and jumps to the perek.
    /// </summary>
    /// <summary>
    /// App-link subscription. The handler lives on a static event, so it must be
    /// released when the page unloads — otherwise readers recreated by Shell
    /// keep collecting handlers that navigate obsolete pages.
    /// </summary>
    private void SubscribeAppLinks()
    {
        AppLinkHelper.TargetRequested += OnAppLinkRequested;
        Unloaded += (_, _) => AppLinkHelper.TargetRequested -= OnAppLinkRequested;
    }

    private void OnAppLinkRequested(object? sender, AppLinkHelper.AppLinkTarget target)
    {
        // Preview navigation returns to the deepest reader route; ordinary
        // navigation returns to the original root reader. The target must be
        // applied by the same reader that navigation leaves visible.
        var readers = Shell.Current?.Navigation.NavigationStack.OfType<PerekPage>();
        var linkReader = Config.HomeUxPreview.Enabled ? readers?.LastOrDefault() : readers?.FirstOrDefault();
        if (linkReader is not null && linkReader != this)
        {
            return;
        }
        if (Handler is null)
        {
            // Dead page left over from a Shell recreation; detach instead of
            // navigating an obsolete reader.
            AppLinkHelper.TargetRequested -= OnAppLinkRequested;
            return;
        }

        // Last link wins: a newer request supersedes any earlier one still
        // waiting out the initial load.
        var generation = Interlocked.Increment(ref _appLinkGeneration);
        _ = Dispatcher.DispatchAsync(async () =>
        {
            for (var i = 0; i < 100 && _isLoading && generation == _appLinkGeneration; i++)
            {
                await Task.Delay(100);
            }
            if (generation != _appLinkGeneration)
            {
                return;
            }
            try
            {
                ChapterSearch.Close();
                var shell = Shell.Current;
                if (shell != null &&
                    !shell.CurrentState.Location.OriginalString.EndsWith(AppRoutes.Perek, StringComparison.Ordinal))
                {
                    // A link is dependent navigation, not a repeated tap:
                    // queue behind any in-flight transition so the
                    // return-to-reader request cannot be deduplicated away.
                    var readerRoute = Config.HomeUxPreview.Enabled
                        ? AppRoutes.FlyoutPage(AppRoutes.Perek, shell.CurrentState.Location.OriginalString)
                        : AppRoutes.FlyoutPage(AppRoutes.Perek);
                    await ShellAppNavigator.Instance.GoToQueuedAsync(readerRoute);
                }
                if (generation != _appLinkGeneration)
                {
                    // A newer link arrived while this one waited out a
                    // transition or the initial load — it owns the reader now.
                    return;
                }
                // The destination is reached: consume the pending target so a
                // later reader creation cannot re-apply it. Clearing it only
                // here also keeps the target recoverable when navigation fails.
                AppLinkHelper.PendingTarget = null;
                await _viewModel.NavigateToPerekAsync(target.PerekId);
                // A link that landed while the load-failure panel was up replaces
                // it with the freshly navigated perek.
                CarouselLoadingOverlay.Hide();
                if (target.ArticleId is int articleId && Shell.Current != null)
                {
                    await ShellAppNavigator.Instance.GoToQueuedAsync($"articleDetail?articleId={articleId}");
                }
                else if (target.PasukNumber is int pasukNum)
                {
                    // The link names a pasuk (?pasuk=N / #pasuk-N) — land on it
                    // the way a pasuk search result does (#1227).
                    _searchReaderResult = new PasukSearchResult(
                        new Pasuk { PasukNum = pasukNum, Text = string.Empty },
                        target.PerekId, string.Empty);
                    await ApplySearchReaderLocationAsync();
                }
            }
            #pragma warning disable S2221 // Deliberate failure boundary: app-link navigation failure is log-only
            catch (Exception ex) //NOSONAR — app-link navigation failure is log-only.
            {
                #pragma warning restore S2221
                Console.Error.WriteLine($"App-link navigation failed: {ex}");
            }
        });
    }

    private int GetInitialPerekId()
    {
        // A perek explicitly requested by navigation (e.g. calendar day tap)
        // wins over search-reader and preference defaults.
        if (_pendingPerekId is int pendingPerek)
        {
            _pendingPerekId = null;
            return pendingPerek;
        }
        if (_searchReaderResult is { } result)
        {
            return GetSearchPerekId(result);
        }
        // A link that opened the app (cold start) wins over preferences.
        if (AppLinkHelper.PendingTarget is { } pendingTarget)
        {
            AppLinkHelper.PendingTarget = null;
            _pendingArticleId = pendingTarget.ArticleId;
            if (pendingTarget.ArticleId is null && pendingTarget.PasukNumber is int coldPasuk)
            {
                // A pasuk-anchored link lands on the pasuk like a pasuk search
                // result once the initial load settles (#1227).
                _searchReaderResult = new PasukSearchResult(
                    new Pasuk { PasukNum = coldPasuk, Text = string.Empty },
                    pendingTarget.PerekId, string.Empty);
            }
            return pendingTarget.PerekId;
        }

        // The deterministic E2E start chapter is a preference fallback, not
        // an override of explicit navigation into another reader instance.
        if (int.TryParse(Environment.GetEnvironmentVariable("BIBLE_E2E_PEREK"), out var e2ePerek)
            && e2ePerek is > 0 and <= 929)
        {
            return e2ePerek;
        }
        var prefs = PreferencesService.Instance;
        if (prefs.PerekToLoad == PerekToLoad.Todays)
        {
            if (PerekDataService.Instance.IsLoaded)
            {
                return PerekDataService.Instance.GetTodaysPerekId();
            }

            return 1; // Fallback if tanah not loaded (LoadingPage loads it, but race possible)
        }
        var last = prefs.LastLearntPerek;
        return last is > 0 and <= 929 ? last.Value : 1;
    }

    protected override void OnNavigatedTo(NavigatedToEventArgs args)
    {
        base.OnNavigatedTo(args);
        CarouselLoadingOverlay.ReaderNavigatedTo();
        _carousel.ReaderNavigatedTo();
        SetAnalyticsScreenForPerek();
    }

    protected override void OnNavigatedFrom(NavigatedFromEventArgs args)
    {
        CarouselLoadingOverlay.ReaderNavigatedFrom();
        _carousel.ReaderNavigatedFrom();
        base.OnNavigatedFrom(args);
    }



    /// <summary>
    /// The reader reports its own logical screen from page lifecycle and
    /// carousel swipes — transitions a Shell-level screen_view would
    /// double-count — so the Shell report is suppressed.
    /// </summary>
    public AnalyticsScreen? AnalyticsScreen => null;

    /// <summary>
    /// Emits the visible surface's screen_view once the perek resolves
    /// (#3378): the reader itself (AlHaperek/{id} + canonical source) or,
    /// while the articles view is up, its perek-scoped list. A pre-load
    /// NavigatedTo with id 0 never emits — the post-load call owns the
    /// initial visit.
    /// </summary>
    private void SetAnalyticsScreenForPerek()
    {
        if (_viewModel.PerekId <= 0)
        {
            return;
        }
        AnalyticsScreens.Report(_chrome.IsShowingArticles
            ? AnalyticsScreens.ForArticlesList("ReaderArticles", ArticlesListScope.Perek,
                _viewModel.PerekId, _viewModel.Source)
            : AnalyticsScreens.ForPerek(_viewModel.PerekId, _viewModel.Source));
    }

    /// <summary>
    /// Handles tap on pasuk - toggles selection if in selection mode.
    /// </summary>
    private async void OnPasukTapped(object? sender, TappedEventArgs e)
    {
        if (ChapterSearch.IsSearchOpen)
        {
            ChapterSearch.Close();
            return;
        }
#if ANDROID
        // On Android, taps are handled natively via LongPressBehavior.NativeTapped
        // because (a) MAUI's TapGestureRecognizer fails in nested CarouselView >
        // CollectionView and (b) with e.Handled=true on Down the MAUI gesture also
        // fires after a long-press release, immediately undoing the selection.
        await Task.CompletedTask;
        return;
#else
        // Cancel any pending long-press timers
        LongPressBehavior.CancelAllPending();

        // Skip tap if long press just happened (prevents tap-on-release from toggling selection off)
        if (_gestureTiming.IsLongPressDebounced)
        {
            return;
        }

        // If in selection mode, tap toggles selection
        if (e.Parameter is int pasukNum
            && _viewModel.Perek?.Pasukim.FirstOrDefault(p => p.PasukNum == pasukNum) is { } pasuk)
        {
            await HandlePasukTapAsync(pasuk);
        }
#endif
    }

    /// <summary>
    /// Native tap handler fired by LongPressBehavior on Android.
    /// MAUI's TapGestureRecognizer fails inside nested CarouselView > CollectionView
    /// DataTemplates, so we detect taps via the same native Touch event that the
    /// long-press behavior already hooks into.
    /// </summary>
    private async void OnPasukNativeTapped(object? sender, EventArgs e)
    {
        if (ChapterSearch.IsSearchOpen)
        {
            ChapterSearch.Close();
            return;
        }
        // Skip tap if long press just happened
        if (_gestureTiming.IsLongPressDebounced)
        {
            return;
        }

        if (sender is LongPressBehavior behavior &&
            ResolvePasuk(behavior.AssociatedView?.BindingContext) is { } pasuk)
        {
            await HandlePasukTapAsync(pasuk);
        }
    }

    /// <summary>
    /// Resolves the logical pasuk behind a row's BindingContext — rows bind to
    /// <see cref="PasukDisplayItem"/> so שניים מקרא copies map to the same pasuk.
    /// </summary>
    private static Pasuk? ResolvePasuk(object? bindingContext) => bindingContext switch
    {
        PasukDisplayItem item => item.Pasuk,
        Pasuk pasuk => pasuk,
        _ => null
    };

    /// <summary>
    /// Handles right-click on pasuk - enters selection mode (Windows only).
    /// </summary>
    private void OnPasukRightClicked(object? sender, TappedEventArgs e)
    {
#if WINDOWS
        if (e.Parameter is int pasukNum)
        {
            // Don't note a long press - right-click doesn't need debounce
            // Entering selection must not kill in-flight playback or its moving
            // word marker (#2473).
            ResetRecitationContext(stopPlayback: false);
            var wasEmpty = _viewModel.SelectedPasukNums.Count == 0;
            _viewModel.ToggleSelectedPasuk(pasukNum);
            UpdatePasukSelection();
            // Vibrate when entering selection mode
            if (wasEmpty && _viewModel.SelectedPasukNums.Count > 0)
            {
                SelectionHaptics.Trigger();
            }
        }
#endif
    }

    /// <summary>
    /// Handles pointer press - starts long-press timer.
    /// </summary>
    private void OnPasukPointerPressed(object? sender, PointerEventArgs e)
    {
        // Mobile platforms use native long-press recognition.
        if (OperatingSystem.IsAndroid() || OperatingSystem.IsIOS() || OperatingSystem.IsMacCatalyst())
        {
            return;
        }

        // Don't start long-press detection if scrolling
        if (IsScrolling)
        {
            return;
        }

        _longPressTokenSource?.Cancel();
        _longPressTokenSource?.Dispose();
        _longPressTokenSource = new CancellationTokenSource();

        if (sender is Border border && ResolvePasuk(border.BindingContext) is { } pasuk)
        {
            _pressedPasukNum = pasuk.PasukNum;

            // Start long-press detection
            _ = DetectLongPressAsync(pasuk.PasukNum, _longPressTokenSource.Token);
        }
    }

    /// <summary>
    /// Handles pointer release - cancels long-press timer.
    /// </summary>
    private void OnPasukPointerReleased(object? sender, PointerEventArgs e)
    {
        _longPressTokenSource?.Cancel();
        _pressedPasukNum = -1;
    }

    /// <summary>
    /// Detects long press after duration.
    /// </summary>
    private async Task DetectLongPressAsync(int pasukNum, CancellationToken token)
    {
        try
        {
            await Task.Delay(ReaderGestureTiming.LongPressDurationMs, token);

            // If we get here, the press was held long enough
            // Double-check we're not scrolling and pasuk is still pressed
            if (!token.IsCancellationRequested && _pressedPasukNum == pasukNum && !IsScrolling)
            {
                _gestureTiming.NoteLongPress();

                ResetRecitationContext(stopPlayback: false);
                var wasEmpty = _viewModel.SelectedPasukNums.Count == 0;
                _viewModel.ToggleSelectedPasuk(pasukNum);

                // Must run on UI thread
                MainThread.BeginInvokeOnMainThread(() =>
                {
                    UpdateSelectionBar();
                    // Vibrate when entering selection mode
                    if (wasEmpty && _viewModel.SelectedPasukNums.Count > 0)
                    {
                        SelectionHaptics.Trigger();
                    }
                });
            }
        }
        catch (TaskCanceledException)
        {
            // Press was released before long press duration - ignore
        }
    }

    /// <summary>
    /// Handles long press on pasuk via custom LongPressBehavior - enters selection mode (Android).
    /// </summary>
    private void OnPasukLongPressed(object? sender, EventArgs e)
    {
#if ANDROID || IOS || MACCATALYST
        _gestureTiming.NoteLongPress();

        // The sender is the LongPressBehavior - get the Pasuk from the associated view's BindingContext
        if (sender is LongPressBehavior behavior &&
            ResolvePasuk(behavior.AssociatedView?.BindingContext) is { } pasuk)
        {
            ResetRecitationContext(stopPlayback: false);
            var wasEmpty = _viewModel.SelectedPasukNums.Count == 0;
            _viewModel.ToggleSelectedPasuk(pasuk.PasukNum);
            UpdateSelectionBar();
            // Vibrate when entering selection mode
            if (wasEmpty && _viewModel.SelectedPasukNums.Count > 0)
            {
                SelectionHaptics.Trigger();
            }
        }
#endif
    }

    /// <summary>
    /// Updates the selection bar after selection change.
    /// The visual state is handled by DataTrigger in XAML.
    /// </summary>
    private void UpdatePasukSelection()
    {
        UpdateSelectionBar();
    }

    #region Selection Bar Methods

    private void UpdateSelectionBar()
    {
        if (_viewModel == null)
        {
            return;
        }

        var count = _viewModel.SelectedPasukNums.Count;
        var focused = _focusedPasuk != null;
        // The focused pasuk keeps the shared reader toolbar (full pasuk source,
        // scoped search, #2466); the Back-only selection bar is for the other
        // transient surfaces — a pesukim selection, the chapter recitation
        // mode, or an in-flight clip with no focused pasuk (#2370).
        var selectionBarMode = ReaderSurfaceState.ShowsSelectionBar(count, _chapterRecitationSelection,
            focused, _recitationCursor.PlayingKey != null);
        ChapterSearch.SetFocusedPasukScope(focused);
        var ordinarySelection = count > 0 && !_chapterRecitationSelection && _focusedPasuk == null;
        SelectionBar.SetSelectionActionsVisible(ordinarySelection);
        SelectionBar.SetRecitationVisible(RecitationAvailable);
        var perek = _viewModel.Perek;
        var track = perek == null ? null : RecitationService.Instance.GetTrack(perek.PerekId);
        var downloading = _recitationDownload.IsPending;
        // An active playback can always be paused — even for a perek whose word
        // timings are still pending (chapter playback needs no alignment). A
        // published recording without installed audio stays tappable (#3704):
        // the tap downloads the sefer's pack in place and then plays.
        var recitationEnabled = !downloading && !_recitationBusy && perek != null && track != null &&
            (_recitationCursor.PlayingKey != null ||
                (track.Matches(perek.Pasukim) && (_chapterRecitationSelection || track.AlignmentStatus == "ready")));
        var hasAudio = perek != null && RecitationService.Instance.HasAudio(perek.PerekId);
        // The glyph must match what the button does: only bar-issued playback
        // pauses, so a word preview still playing shows Play (it starts the
        // chapter at the bookmark), like the website's preview state.
        var recitationVisual = downloading ? ReaderSelectionBar.RecitationVisual.Downloading :
            RecitationPlayer?.CurrentState == CommunityToolkit.Maui.Core.MediaElementState.Playing && _recitationCursor.BarIssued
                ? ReaderSelectionBar.RecitationVisual.Pause
                : RecitationPlayer?.CurrentState is CommunityToolkit.Maui.Core.MediaElementState.Playing or CommunityToolkit.Maui.Core.MediaElementState.Paused or CommunityToolkit.Maui.Core.MediaElementState.Buffering
                    ? ReaderSelectionBar.RecitationVisual.Resume : ReaderSelectionBar.RecitationVisual.Play;
        var hint = _recitationBusy ? "טוען את הקלטת הפרק..." :
            downloading ? "מוריד את הקלטות הספר..." : track == null ? "אין הקלטה לפרק זה" :
            !hasAudio ? (recitationEnabled ? "הורדת הקלטות הספר והשמעה" : "ההקלטה אינה תואמת לטקסט המותקן") :
            !_chapterRecitationSelection && track.AlignmentStatus != "ready" && _recitationCursor.PlayingKey == null ? "הקראת מילים ופסוקים אינה זמינה" :
            recitationEnabled ? "הקראה" : "ההקלטה אינה תואמת לטקסט המותקן";
        SelectionBar.SetRecitationState(recitationEnabled, recitationVisual, hint);

        var searching = ChapterSearch.IsSearchOpen;
        Shell.SetNavBarIsVisible(this, false);
        ReaderToolbar.IsVisible = !ExitFullScreenButton.IsVisible;
        if (Config.HomeUxPreview.Enabled)
        {
            if (selectionBarMode || searching || _focusedPasuk is not null)
            {
                RevealHomeUxControls();
            }
            else
            {
                RefreshIdleHomeUxControls();
            }
        }
        (Shell.Current as AppShell)?.SetPageNavHidden(this, selectionBarMode || searching);
        Shell.SetBackButtonBehavior(this, new BackButtonBehavior { IsVisible = !searching });
        // Selection mode paints the shared accent over the whole band; otherwise
        // bind the reader band colors so a theme flip repaints both surfaces.
        if (selectionBarMode)
        {
            var primary = (Color)Microsoft.Maui.Controls.Application.Current!.Resources["Primary"];
            Shell.SetBackgroundColor(this, primary);
            ReaderToolbar.BackgroundColor = primary;
        }
        else
        {
            this.SetAppThemeColor(Shell.BackgroundColorProperty, SharedTopBar.BandLight, SharedTopBar.BandDark);
            // SharedTopBar, not VisualElement — the iOS-specific using alias
            // shadows VisualElement on net11.0-ios.
            ReaderToolbar.SetAppThemeColor(SharedTopBar.BackgroundColorProperty, SharedTopBar.BandLight, SharedTopBar.BandDark);
        }
        NormalNavigationBar.BarVisible = !selectionBarMode && !searching;
        // The header names the focused pasuk — sefer, perek and pasuk together —
        // instead of the plain perek source (#2466).
        if (focused)
        {
            NormalNavigationTitle.Text = $"{_viewModel.Source} {_focusedPasuk!.PasukNumHeb}";
        }
        else
        {
            // Selection updates also run before the first chapter finishes loading.
            // Keep the source binding alive so that a null startup value cannot
            // leave the chapter title blank, and later swipes update it as well.
            NormalNavigationTitle.SetBinding(Button.TextProperty, nameof(PerekViewModel.Source));
        }
        // The capsule Back covers the focused-pasuk return on every platform
        // (#2467) — the hamburger glyph and its flyout role never change.
        NormalNavigationBar.RefreshBackState();
        SearchTitleHost.IsVisible = searching;
        SearchTitleHost.Content = searching ? _searchHeader : null;
        ChapterSearch.IsVisible = searching;
        ContentArea.IsVisible = !searching;
        SelectionBar.IsVisible = selectionBarMode && !searching;
        SelectionBar.SetCount(count);
    }

    private void ClearAllSelections()
    {
        // Closing the focused pasuk keeps playback going (the bar is still
        // visible); leaving selection or chapter mode stops it. A download→play
        // the focused view itself started is dropped with it so no pasuk
        // suddenly starts on the perek screen after Back (#3704); a bar-owned
        // request stays — its spinner is still showing there.
        if (_focusedPasuk is { } dismissing)
        {
            _recitationDownload.CancelOwner($"pasuk:{_viewModel.PerekId}:{dismissing.PasukNum}");
        }
        ResetRecitationContext(stopPlayback: _focusedPasuk == null);
        _viewModel.ClearSelected();
        UpdateSelectionBar();
    }

    private void OnSelectionBackClicked(object? sender, EventArgs e)
    {
        ClearAllSelections();
    }

    private async void OnSelectionShareClicked(object? sender, EventArgs e)
    {
        if (_viewModel.Perek is not { Pasukim: { } pasukim } perek)
        {
            return;
        }
        var selected = pasukim.Where(pasuk => _viewModel.IsPasukSelected(pasuk.PasukNum)).ToList();
        var url = ScriptureShareLinkBuilder.ForPerekSelection(perek.PerekId,
            selected.Select(pasuk => pasuk.PasukNum).ToArray(), pasukim.Count);
        await SharePesukimAsync(selected, url);
    }

    private Task ShareChapterAsync() =>
        _viewModel.Perek is { Pasukim: { Count: > 0 } pasukim } perek
            ? SharePesukimAsync(pasukim, ScriptureShareLinkBuilder.ForPerek(perek.PerekId))
            : Task.CompletedTask;

    private Task SharePesukimAsync(IEnumerable<Pasuk> pasukim, string url)
    {
        var source = _viewModel.Source;
        var text = ScriptureShareLinkBuilder.FormatPerekText(source, pasukim);
        return string.IsNullOrEmpty(text) ? Task.CompletedTask : Share.RequestAsync(new ShareTextRequest
        {
            Text = ScriptureShareLinkBuilder.AppendToSharedText(text, url),
            Title = source,
        });
    }

    private async void OnSelectionCopyClicked(object? sender, EventArgs e)
    {
        var selected = _viewModel.Perek?.Pasukim?
            .Where(pasuk => _viewModel.IsPasukSelected(pasuk.PasukNum)) ?? [];
        var text = ScriptureShareLinkBuilder.FormatPerekText(_viewModel.Source, selected);
        if (string.IsNullOrEmpty(text))
        {
            return;
        }

        await Clipboard.SetTextAsync(text);
        SelectionHaptics.Trigger();
        await SelectionBar.FlashCopiedAsync();
    }

    #endregion

    #region Circular Menu Methods

    /// <summary>
    /// Handles menu item click - keeps menu open (don't close).
    /// </summary>
    private void OnMenuItemClicked(object? sender, EventArgs e)
    {
        // Menu stays open - user can click multiple satellites
        // Menu closes only when clicking the hamburger button again
    }

    /// <summary>
    /// Whether a transient reader surface would consume Back — mirrors
    /// <see cref="TryHandleReaderBack"/>'s ordering without acting on it, so
    /// the capsule's enabled state reflects the same surfaces the shared
    /// back pipeline serves (#2467).
    /// </summary>
    private bool OwnsReaderReturnSurface() =>
        ExitFullScreenButton.IsVisible
        || ReaderMenuOverlay.IsOpen
        || PerushimPanel.IsOpen
        || ChapterSearch.IsSearchOpen
        || ReaderSurfaceState.IsActive(_viewModel.SelectedPasukNums.Count,
            _chapterRecitationSelection, _focusedPasuk != null,
            _recitationCursor.PlayingKey != null);

    /// <summary>
    /// Opens/closes the reader options menu (הקראות, שניים מקרא, תיקון קוראים).
    /// </summary>
    private void OnReaderMenuButtonClicked(object? sender, EventArgs e) => ReaderMenuOverlay.Toggle();

    /// <summary>
    /// קריינות header play button - plays the whole perek's recording.
    /// </summary>
    private async void OnHeaderPlayClicked(object? sender, EventArgs e)
    {
        if (_viewModel.Perek is { } perek)
        {
            await PlayRecitationAsync($"chapter:{perek.PerekId}", downloadIfMissing: true);
        }
    }

    /// <summary>
    /// שניים מקרא menu item - toggles double rendering of every pasuk.
    /// </summary>
    private void OnShnayimMikraTapped(object? sender, EventArgs e)
    {
        _viewModel.IsShnayimMikraEnabled = !_viewModel.IsShnayimMikraEnabled;
    }

    /// <summary>
    /// תיקון קוראים menu item - toggles the continuous reading flow.
    /// </summary>
    private void OnTikkunKorimTapped(object? sender, EventArgs e)
    {
        _viewModel.IsTikkunKorimEnabled = !_viewModel.IsTikkunKorimEnabled;
        Dispatcher.Dispatch(RefreshCurrentReadingProgressMeasurement);
    }

    /// <summary>
    /// הסתר שם השם menu item - toggles divine-name display masking. The change
    /// persists through PreferencesService and bumps DivineNameMasking.Revision,
    /// which the pasukim MultiBinding and TikkunFlowView pick up to re-render.
    /// </summary>
    private void OnDivineNameMaskingTapped(object? sender, EventArgs e)
    {
        _viewModel.DivineNameMaskingEnabled = !_viewModel.DivineNameMaskingEnabled;
    }

    /// <summary>
    /// Tap on the תיקון קוראים text - toggles niqqud+taamim for the entire perek.
    /// Runs on a dedicated view so it cannot trigger selection, playback or navigation.
    /// </summary>
    private void OnTikkunTextTapped(object? sender, TappedEventArgs e)
    {
#if ANDROID
        // On Android, taps are handled natively via LongPressBehavior.NativeTapped —
        // MAUI's TapGestureRecognizer fails inside nested CarouselView templates.
        return;
#else
        _viewModel.TikkunMarksHidden = !_viewModel.TikkunMarksHidden;
#endif
    }

    /// <summary>
    /// Native tap on the תיקון קוראים flow — fires from LongPressBehavior on Android.
    /// </summary>
    private void OnTikkunNativeTapped(object? sender, EventArgs e)
    {
        _viewModel.TikkunMarksHidden = !_viewModel.TikkunMarksHidden;
    }

    /// <summary>Feeds the תיקון reading axis plus the Debug-only scroll-offset E2E probe (#2624).</summary>
    private void OnTikkunScrolled(object? sender, ScrolledEventArgs e)
    {
        ReaderScrollTop.NoteScrollOffset(sender, e);
        if (sender is not ScrollView { IsVisible: true, BindingContext: Perek owner } scrollView
            || owner != _viewModel.Perek)
        {
            return;
        }

        UpdateTikkunReadingProgress(scrollView, e.ScrollY);
#if ANDROID
        UpdateHomeUxScroll(scrollView, 0);
#else
        UpdateHomeUxScroll(scrollView, e.ScrollY - _homeUxTikkunOffset);
        _homeUxTikkunOffset = e.ScrollY;
#endif
    }

    /// <summary>Publishes the initial probe and reading position once the surface exists (#2624).</summary>
    private void OnTikkunLoaded(object? sender, EventArgs e)
    {
        if (sender is ScrollView scrollView)
        {
            ReaderScrollTop.NoteScrollOffset(sender, scrollView.ScrollY);
            Dispatcher.Dispatch(() => UpdateTikkunReadingProgress(scrollView, scrollView.ScrollY));
        }
    }

    private void OnTikkunFlowSizeChanged(object? sender, EventArgs e)
    {
        if (sender is TikkunFlowView flowView && ContainingTikkunScroll(flowView) is { } scrollView)
        {
            UpdateTikkunReadingProgress(scrollView, scrollView.ScrollY);
        }
    }

    private void OnTikkunScrollSizeChanged(object? sender, EventArgs e)
    {
        // The viewport height is half of the completion measurement; resizing
        // the window or rotating the device can change it while the already
        // laid-out flow keeps exactly the same size.
        if (sender is ScrollView scrollView)
        {
            UpdateTikkunReadingProgress(scrollView, scrollView.ScrollY);
        }
    }

    /// <summary>
    /// Feeds the same ViewModel axis the pasuk list uses. The continuous flow is
    /// scripture content, so its pasuk hairline remains live in תיקון קוראים;
    /// only commentary interpolation is absent because that surface does not
    /// render commentary.
    /// </summary>
    private void UpdateTikkunReadingProgress(ScrollView scrollView, double scrollY)
    {
        if (!scrollView.IsVisible || scrollView.Height <= 0 ||
            scrollView.BindingContext is not Perek owner || owner != _viewModel.Perek ||
            FindTikkunFlow(scrollView) is not { } flowView ||
            flowView.MeasureReadingLayout() is not { } layout)
        {
            return;
        }

        var viewportTop = scrollY -
            scrollView.GetScrollPositionForElement(flowView, ScrollToPosition.Start).Y;
        // Home navigation overlays the toolbar on the fixed viewport. Its
        // visible height is part of the raw scroller top but not readable text;
        // the initial content inset already lives inside viewportTop, so adding
        // only the currently visible strip does not subtract that inset twice.
        var topChromeOcclusion = Config.HomeUxPreview.Enabled &&
            ReaderScrollMetrics.OverlayMayCover(ReaderToolbar) && ReaderToolbar.Height > 0
            ? Math.Clamp(ReaderToolbar.Height + ReaderToolbar.TranslationY, 0, ReaderToolbar.Height)
            : 0;
        // iOS extends the dock over the home-indicator inset and translates
        // that strip off screen; only the visible part occludes reading. The
        // regular list measures the same overlap from native screen geometry.
        var bottomChromeOcclusion = ReaderScrollMetrics.OverlayMayCover(BottomBar) && BottomBar.Height > 0
            ? Math.Clamp(BottomBar.Height - BottomBar.TranslationY, 0, BottomBar.Height)
            : 0;
        var contentEndVisible = TikkunReadingProgress.ContentEndVisible(
            layout.TextEnd, viewportTop, scrollView.Height, bottomChromeOcclusion);
        var anchorPasukNum = TikkunReadingProgress.AnchorPasuk(
            layout.Words, viewportTop, scrollView.Height, topChromeOcclusion);
        if (anchorPasukNum is null && contentEndVisible && layout.Words.Count > 0)
        {
            // The tail can end in intentional paragraph whitespace. Completion
            // is still authoritative there; use the final pasuk as its anchor.
            anchorPasukNum = layout.Words[^1].PasukNum;
        }
        if (anchorPasukNum is { } pasukNum)
        {
            _viewModel.UpdateTikkunReadingProgress(pasukNum, contentEndVisible);
        }
    }

    private static TikkunFlowView? FindTikkunFlow(ScrollView scrollView) =>
        (scrollView.Content as VisualElement)?.GetVisualTreeDescendants()
            .OfType<TikkunFlowView>()
            .FirstOrDefault();

    private static ScrollView? ContainingTikkunScroll(VisualElement flowView)
    {
        for (Element? element = flowView.Parent; element is not null; element = element.Parent)
        {
            if (element is ScrollView scrollView)
            {
                return scrollView;
            }
        }
        return null;
    }

    /// <summary>
    /// Shows the perek picker popup.
    /// </summary>
    private void OnPerekPickerClicked(object? sender, EventArgs e)
    {
        // Menu stays open - don't close
        // Show the cascading perek picker popup with current perek pre-selected
        PerekPickerPopup.Show(_viewModel.PerekId);
    }

    /// <summary>
    /// Handles perek selection from the picker popup — the shared chrome
    /// completes the cleanup (fan closes) and navigates via the perek adapter.
    /// </summary>
    private async void OnPerekPickerSelected(int perekId) =>
        await _chrome.CompletePickerSelectionAsync(perekId);

    /// <summary>
    /// Loads articles for the current perek from the StarterService snapshot —
    /// same Priority ordering and Author wiring the GraphQL query produced.
    /// The shared chrome calls this through its ReloadArticlesAsync adapter
    /// when the articles view opens or the perek changes underneath it.
    /// </summary>
    private void LoadArticles()
    {
        try
        {
            ArticlesCollection.ItemsSource = ArticleListGroup.Build(
                StarterService.Instance.GetDailyArticles(_viewModel.PerekId, _dailyDateNum),
                StarterService.Instance.GetFurtherReadingArticles(_viewModel.PerekId));
        }
        #pragma warning disable S2221 // Deliberate failure boundary: articles list degrades to empty
        catch (Exception ex) //NOSONAR — articles list degrades to empty.
        {
            #pragma warning restore S2221
            Console.Error.WriteLine($"Error loading articles: {ex.Message}");
            ArticlesCollection.ItemsSource = new List<ArticleListGroup>();
        }
    }

    /// <summary>
    /// Handles carousel item changed after a swipe.
    /// The carousel collection is NEVER modified here - all items are pre-loaded in the window.
    /// This avoids MAUI CarouselView position/item desync bugs.
    /// </summary>
    private async void OnCarouselItemChanged(object? sender, CurrentItemChangedEventArgs e)
    {
        // During initial collection assignment the CarouselView fires spurious
        // CurrentItemChanged events (e.g. for position-0 / bereshit-1).
        // Ignore them — the ViewModel already holds the correct perek.
        if (_carousel.IsInitializing)
        {
            DebugLog.Write($"[Carousel] OnChanged IGNORED (initializing)");
            return;
        }

        var incomingId = (e.CurrentItem as Perek)?.PerekId ?? -1;
        var previousId = (e.PreviousItem as Perek)?.PerekId ?? -1;

        if (e.CurrentItem is not Perek perek || perek.PerekId <= 0 || perek.PerekId == _viewModel.PerekId)
        {
            DebugLog.Write($"[Carousel] OnChanged SKIPPED incoming={incomingId} vmPerek={_viewModel.PerekId}");
            return;
        }

        LongPressBehavior.CancelAllPending();
        _longPressTokenSource?.Cancel();
        _pressedPasukNum = -1;

        ResetRecitationSession();

        var hasPasukim = perek.Pasukim != null && perek.Pasukim.Count > 0;
        DebugLog.Write($"[Carousel] OnChanged PROCESS incoming={incomingId} prev={previousId} vmPerek={_viewModel.PerekId} pos={_viewModel.CarouselPosition} hasPasukim={hasPasukim}");

        // Lazy-load pasukim if not yet loaded (~5ms from SQLite, non-blocking)
        if (!hasPasukim)
        {
            await _viewModel.EnsurePasukimLoadedAsync(perek);
        }

        // A timed-out fresh-load attempt may still be running detached — it is
        // now obsolete and must not overwrite the perek this swipe landed on.
        _viewModel.InvalidatePendingLoads();
        _lastProgressList = null;
        _lastProgressAnchorItem = null;
        _progressMeasureRow = null;

        // Synchronous state update — fast, no guard needed.
        // The carousel collection is NEVER modified here, so no re-entrancy risk.
        _viewModel.Perek = perek;
        // The rows or continuous flow of an already-realized carousel page may
        // have sized before the ViewModel caught up with the swipe. Re-read the
        // active surface once after the ownership change; this navigation-time
        // lookup is not part of the per-scroll path.
        Dispatcher.Dispatch(RefreshCurrentReadingProgressMeasurement);
        _viewModel.ClearSelected();
        UpdateSelectionBar();
        SetAnalyticsScreenForPerek();

        // Persist the current perek as last learnt so the user can resume here
        _viewModel.SaveLastLearntPerek();

        _chrome.RefreshPrevNext();

        DebugLog.Write($"[Carousel] OnChanged DONE vmPerek={_viewModel.PerekId} pos={_viewModel.CarouselPosition}");

        // Fire async tasks in the background — never block the next swipe
        UpdateArticlesCount();
        _ = _viewModel.LoadPerushimAsync(perek.PerekId);
        _ = _viewModel.PreloadAdjacentPasukimAsync(perek.PerekId);
        if (_chrome.IsShowingArticles)
        {
            LoadArticles();
        }
    }

    /// <summary>
    /// Links inside rendered note content: /929/ targets navigate natively,
    /// /pedia/ slugs open the Tanahpedia entry page, the rest open in the
    /// browser (#1227).
    /// </summary>
    private async void OnContentLinkTapped(object? sender, LinkTappedEventArgs e)
    {
        e.Handled = true;
        try
        {
            await AppLinkHelper.FollowHtmlLinkAsync(e.Url, Launcher.Default, ShellAppNavigator.Instance);
        }
        #pragma warning disable S2221 // Deliberate failure boundary: link navigation/launcher failure must not crash the reader
        catch (Exception ex) //NOSONAR — link navigation/launcher failure must not crash the reader.
        {
            #pragma warning restore S2221
            // async void - an unhandled navigation/launcher exception is a crash.
            Console.Error.WriteLine($"Content link navigation failed for {e.Url}: {ex}");
        }
    }

    #endregion
}
