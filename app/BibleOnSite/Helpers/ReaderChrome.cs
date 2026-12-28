using BibleOnSite.Controls;
using BibleOnSite.Models;
using BibleOnSite.Services;

namespace BibleOnSite.Helpers;

/// <summary>
/// The bottom-bar surface shared by the readers — the contract
/// <see cref="Controls.ReaderBottomBar"/> already satisfies. Abstracted so
/// the coordinator is unit-testable without inflating XAML controls.
/// </summary>
public interface IReaderBottomBarSurface
{
    event EventHandler? PerushimToggleRequested;
    event EventHandler? TextModeRequested;
    event EventHandler? ReadingRequested;
    event EventHandler? ArticlesRequested;
    event EventHandler? FullScreenRequested;

    /// <summary>Mirrors the perushim sheet's open state onto the chevron glyph.</summary>
    bool IsPerushimOpen { get; set; }

    /// <summary>Whether the articles view is selected.</summary>
    bool IsArticlesActive { get; set; }

    /// <summary>Returns keyboard focus to the perushim entry point after the sheet closes.</summary>
    void FocusPerushimToggle();

    bool IsVisible { get; set; }
}

/// <summary>
/// The perushim bottom-sheet surface shared by the readers — the contract
/// <see cref="Controls.PerushimSheet"/> already satisfies.
/// </summary>
public interface IReaderPerushimSheetSurface
{
    bool IsOpen { get; }

    /// <summary>Whether keyboard focus is still inside the sheet's disappearing surface.</summary>
    bool ContainsKeyboardFocus { get; }

    /// <summary>Raised whenever the sheet's open state changes (toggle, pan-dismiss).</summary>
    event EventHandler<bool>? IsOpenChanged;

    /// <summary>Toggles the sheet open/closed with a slide animation.</summary>
    Task ToggleAsync(double hostHeight, double maxExpandedHeight, double hostWidth, double dockedWidth);

    /// <summary>Fits the open sheet to the current reader layout.</summary>
    void Resize(double hostHeight, double maxExpandedHeight, double hostWidth, double dockedWidth);

    /// <summary>Closes the sheet without animation (e.g. entering articles view).</summary>
    void CloseImmediate();
}

/// <summary>
/// The articles-strip surface shared by the readers — the contract
/// <see cref="Controls.ReaderArticlesView"/> already satisfies.
/// </summary>
public interface IReaderArticlesSurface
{
    /// <summary>Raised when an article card is tapped (selection self-clears).</summary>
    event EventHandler<Article>? ArticleSelected;

    bool IsVisible { get; set; }

    /// <summary>Items layout; a desktop companion pane narrows a grid to one column.</summary>
    IItemsLayout ItemsLayout { get; set; }
}

/// <summary>
/// The ⋮ options-menu surface shared by the readers — the contract
/// <see cref="Controls.ReaderMenuPanel"/> satisfies on readers that carry the
/// menu; readers without one pass null.
/// </summary>
public interface IReaderMenuSurface
{
    /// <summary>
    /// Whether the articles view is the active content. In articles mode the
    /// menu shows only הסתר שם השם — the שניים מקרא and תיקון קוראים scripture
    /// actions do not apply to an article catalogue (#3401).
    /// </summary>
    bool IsArticlesMode { get; set; }
}

/// <summary>
/// The named controls a reader page hands to <see cref="ReaderChrome"/>. Every
/// reader declares the same chrome in XAML, so the surfaces are identical —
/// only the division adapters in <see cref="ReaderChromeActions"/> differ.
/// </summary>
public sealed class ReaderChromeSurfaces
{
    public required IReaderBottomBarSurface BottomBar { get; init; }
    public required IReaderPerushimSheetSurface PerushimSheet { get; init; }
    public required ReaderFanMenu FanMenu { get; init; }
    public required ReaderFanMenuSatellite PreviousSatellite { get; init; }
    public required ReaderFanMenuSatellite NextSatellite { get; init; }
    public required ReaderExitFullscreenButton ExitFullscreenButton { get; init; }
    public required IReaderArticlesSurface ArticlesView { get; init; }

    /// <summary>The reading content hidden while articles show (the carousel).</summary>
    public required VisualElement ReaderContent { get; init; }

    /// <summary>Preview reading surface when the heading and list must travel together.</summary>
    public VisualElement? PreviewReadingSurface { get; init; }

    /// <summary>
    /// The ⋮ options menu whose actions follow the active content mode
    /// (#3401). Readers without an options menu leave this surface null.
    /// </summary>
    public IReaderMenuSurface? MenuPanel { get; init; }

    /// <summary>
    /// The reading-position indicator owned by the reading content — the
    /// articles/text swap hides and restores it with <see cref="ReaderContent"/>
    /// so it never paints over the article cards (#3364). Required but null on
    /// readers with no indicator, so each page declares its surface explicitly.
    /// </summary>
    public required VisualElement? ReadingProgressIndicator { get; init; }

    /// <summary>The reader toolbar row hidden in fullscreen.</summary>
    public required VisualElement Toolbar { get; init; }

    /// <summary>The page root grid — the sheet's toggle geometry host.</summary>
    public required VisualElement Host { get; init; }

    /// <summary>The content area sharing the sheet's lower layout edge.</summary>
    public required VisualElement ContentArea { get; init; }
}

/// <summary>
/// The division-specific plugs <see cref="ReaderChrome"/> needs: unit identity,
/// prev/next capability, article loading/selection and navigation. The
/// transitions they feed are shared; the data is not.
/// </summary>
public sealed class ReaderChromeActions
{
    /// <summary>Pushes the current unit's articles into the articles view.</summary>
    public required Func<Task> ReloadArticlesAsync { get; init; }

    /// <summary>The currently displayed reading unit (scroll-to-start target).</summary>
    public required Func<object?> CurrentUnit { get; init; }

    /// <summary>Explicit scroll target for a reader without a unit carousel.</summary>
    public Func<bool>? ScrollReadingToStart { get; init; }

    /// <summary>Opens the reader's existing navigation picker or catalogue.</summary>
    public Func<Task>? OpenNavigationAsync { get; init; }

    /// <summary>Marks (or clears, on null) the selected article id on the view model.</summary>
    public required Action<int?> SelectArticle { get; init; }

    public required Func<bool> CanGoPrevious { get; init; }
    public required Func<bool> CanGoNext { get; init; }

    /// <summary>Whether a picked id can be navigated to (division range rule).</summary>
    public required Func<int, bool> IsSelectableUnit { get; init; }

    /// <summary>The currently displayed unit's stable id.</summary>
    public required Func<int> CurrentUnitId { get; init; }

    /// <summary>Navigates the reader to a confirmed picked unit id.</summary>
    public required Func<int, Task> NavigateToUnitAsync { get; init; }

    /// <summary>
    /// Steps one unit by desktop input (-1 previous, +1 next), preserving the
    /// page's transient-surface and corpus-edge gating. Windows uses this for
    /// pointer-wheel overflow; other platforms leave it unset.
    /// </summary>
    public Func<int, bool>? TryNavigateUnit { get; init; }

    /// <summary>
    /// Runs after a fullscreen transition completes — page extras such as
    /// closing the search surface or refreshing the Android Back callback.
    /// </summary>
    public Action<bool>? FullscreenStateChanged { get; init; }

    /// <summary>
    /// Runs after the articles/reading-view swap actually settles — the page
    /// re-reads <see cref="ReaderChrome.IsShowingArticles"/> and reports the
    /// analytics surface that is now on screen (#3378). A failed articles
    /// load never swapped the surfaces and notifies nothing.
    /// </summary>
    public Action<bool>? ArticlesVisibilityChanged { get; init; }
}

/// <summary>
/// Owns the reader's chrome-surface state machine shared by the perek, parasha
/// and masora readers (#2573): the perushim sheet toggle geometry and chevron
/// sync, the articles/text view swap, fullscreen enter/exit, the fan's
/// prev/next satellite refresh, and the picker-confirmation cleanup (#2476 —
/// a confirmed pick closes the fan so no dimmed overlay lingers).
///
/// The coordinator subscribes the shared controls' events itself, so the pages
/// carry no duplicated XAML wiring or handler bodies — each page only supplies
/// the surfaces plus the small division adapters. The XAML-control surfaces
/// are interface seams so the whole path is unit-testable without handlers.
/// </summary>
public sealed class ReaderChrome
{
    private readonly ReaderChromeSurfaces _ui;
    private readonly ReaderChromeActions _actions;
    private const string ReaderModeAnimation = nameof(ReaderModeAnimation);
    private const double ReaderTransitionTolerance = 0.5;
    private object? _articlesRequest;
    private object? _readerTransition;
    private double _readerTransitionWidth;
    private (bool InputTransparent, Action RestoreAccessibility)? _readerInteraction;
    private PreferencesService? _spreadPreferences;
    private bool _spreadActive;
    private bool _articlesSpreadActive;
    private Thickness _readingBaseMargin;
    private Thickness _articlesBaseMargin;
    private Thickness _progressBaseMargin;
    private Thickness _bottomBarBaseMargin;
    private int _articlesBaseColumnCount;

#if WINDOWS
    private static readonly global::Windows.UI.ViewManagement.UISettings SystemTextSettings = new();
    private Action? _unsubscribeSystemTextScale;
#endif

#if BIBLEONSITE_UNIT_TESTS
    internal static bool? TestWideCompanionSpread { get; set; }
    internal static Func<double>? TestSystemTextScale { get; set; }
    private static event Action? TestSystemTextScaleChanged;
    internal static void RaiseTestSystemTextScaleChanged() => TestSystemTextScaleChanged?.Invoke();
#endif

    private static bool SupportsWideCompanionSpread =>
#if WINDOWS
        true;
#elif BIBLEONSITE_UNIT_TESTS
        TestWideCompanionSpread ?? false;
#else
        false;
#endif

    public ReaderChrome(ReaderChromeSurfaces surfaces, ReaderChromeActions actions)
    {
        _ui = surfaces;
        _actions = actions;
#if WINDOWS
        if (_actions.TryNavigateUnit is { } tryNavigateUnit)
        {
            // The wheel boundary is the reading surface itself. Navigation
            // chrome and transient overlays are outside that subtree, so their
            // input never pages the unit underneath them (#2766). Carousel
            // readers keep both pasuk rows and the continuous Tikkun layout in
            // this subtree; Moed uses its explicit preview reading surface.
            var readingSurface = _ui.PreviewReadingSurface ?? _ui.ReaderContent;
            ReaderWheelNavigation.Attach(readingSurface, tryNavigateUnit);
            ReaderPointerNavigation.Attach(readingSurface, tryNavigateUnit);
        }
#endif
        if (Config.HomeUxPreview.Enabled)
        {
            _ui.FanMenu.IsVisible = false;
            if (_ui.ContentArea is Layout viewport)
            {
                viewport.IsClippedToBounds = true;
            }
        }
        _ui.ContentArea.SizeChanged += OnReaderViewportResized;
        if (SupportsWideCompanionSpread)
        {
            _ui.ContentArea.Loaded += OnReaderViewportLoaded;
        }
        _ui.ContentArea.Unloaded += OnReaderViewportUnloaded;

        _ui.BottomBar.PerushimToggleRequested += OnPerushimToggleRequested;
        _ui.BottomBar.TextModeRequested += OnTextModeRequested;
        _ui.BottomBar.ReadingRequested += (_, _) => ShowReading();
        _ui.BottomBar.ArticlesRequested += OnArticlesRequested;
        _ui.BottomBar.FullScreenRequested += OnFullScreenRequested;
        _ui.PerushimSheet.IsOpenChanged += (_, isOpen) =>
        {
            _ui.BottomBar.IsPerushimOpen = isOpen;
            ApplyCompanionSpreadLayout(IsShowingArticles);
            if (!isOpen && _ui.PerushimSheet.ContainsKeyboardFocus)
            {
                // A close control inside the sheet disappears with its surface,
                // so keyboard focus must land back on the visible entry point.
                // Focus already on another chrome action such as Articles, whose
                // transition closes the sheet, stays on that action.
                _ui.BottomBar.FocusPerushimToggle();
            }
        };
        _ui.Host.SizeChanged += OnPerushimLayoutChanged;
        _ui.ContentArea.SizeChanged += OnPerushimLayoutChanged;
        _ui.Toolbar.SizeChanged += OnPerushimLayoutChanged;
        _ui.FanMenu.Opening += OnFanMenuOpening;
        _ui.ExitFullscreenButton.ExitRequested += OnExitFullscreenRequested;
        _ui.ArticlesView.ArticleSelected += async (_, article) => await OnArticleSelectedAsync(article);
    }

    /// <summary>Whether the articles view currently replaces the reading content.</summary>
    public bool IsShowingArticles { get; private set; }

    internal bool IsReaderModeTransitioning => _readerTransition is not null;

    // Seam so tests observe the article navigation target without Shell
    // (same pattern as ReaderScrollTop.AnimateScroll).
    internal static Func<int, Task> OpenArticle { get; set; } =
        articleId => ShellAppNavigator.Instance.GoToAsync($"articleDetail?articleId={articleId}");

    // Seam so tests observe the scroll-to-start delegation without a realized
    // scroll surface (the helper itself is covered by ReaderScrollTopTests).
    internal static Func<VisualElement, object?, bool> ScrollToStart { get; set; } =
        ReaderScrollTop.ScrollCurrentUnitToStart;

    /// <summary>
    /// Refreshes the fan's prev/next satellites — enabled state plus the
    /// disabled-opacity workaround for MAUI not repainting disabled buttons in
    /// AbsoluteLayout. No-op while the fan is closed (the next
    /// <see cref="ReaderFanMenu.Opening"/> re-reads the state anyway).
    /// </summary>
    public void RefreshPrevNext()
    {
        if (!_ui.FanMenu.IsOpen)
        {
            return;
        }

        var canPrev = _actions.CanGoPrevious();
        var canNext = _actions.CanGoNext();

        _ui.PreviousSatellite.IsEnabled = canPrev;
        _ui.PreviousSatellite.Opacity = canPrev ? 1.0 : 0.4;

        _ui.NextSatellite.IsEnabled = canNext;
        _ui.NextSatellite.Opacity = canNext ? 1.0 : 0.4;
    }

    /// <summary>
    /// A confirmed picker selection completes the interaction: the picker has
    /// hidden itself and the fan that opened it closes too, leaving the reader
    /// undimmed and interactive (#2476). Then a valid, different unit id
    /// navigates through the division adapter.
    /// </summary>
    public async Task CompletePickerSelectionAsync(int unitId)
    {
        await _ui.FanMenu.CloseAsync();

        if (_actions.IsSelectableUnit(unitId) && unitId != _actions.CurrentUnitId())
        {
            await _actions.NavigateToUnitAsync(unitId);
        }
    }

    /// <summary>Exits fullscreen — restores the toolbar, bottom bar and fan.</summary>
    public void ExitFullScreen()
    {
        var wasExitFocused = ReaderChromeFocus.HasKeyboardFocus(_ui.ExitFullscreenButton);
        _ui.ExitFullscreenButton.IsVisible = false;
        _ui.Toolbar.IsVisible = true;
        _ui.BottomBar.IsVisible = true;
        _ui.FanMenu.IsVisible = !Config.HomeUxPreview.Enabled;
        _actions.FullscreenStateChanged?.Invoke(false);
        RefreshCompanionLayout();
        OnPerushimLayoutChanged(this, EventArgs.Empty);
        if (wasExitFocused && !ReaderChromeFocus.RestoreFocusWithin(_ui.BottomBar as VisualElement ?? _ui.Toolbar))
        {
            ReaderChromeFocus.RestoreFocusWithin(ReadingSurface.IsVisible ? ReadingSurface : _ui.Toolbar);
        }
    }

    /// <summary>Desktop F11 — flips between fullscreen and the normal reader chrome.</summary>
    public void ToggleFullScreen()
    {
        if (_ui.ExitFullscreenButton.IsVisible)
        {
            ExitFullScreen();
        }
        else
        {
            EnterFullScreen();
        }
    }

    /// <summary>Returns to the reading view from the articles view.</summary>
    private void ShowReading()
    {
        _articlesRequest = null;
        if (!IsShowingArticles) { return; }

        IsShowingArticles = false;
        _actions.SelectArticle(null);

        ApplyReaderMode(articles: false);
    }

    private VisualElement ReadingSurface => Config.HomeUxPreview.Enabled
        ? _ui.PreviewReadingSurface ?? _ui.ReaderContent
        : _ui.ReaderContent;

    private void ApplyReaderMode(bool articles)
    {
        CancelReaderTransition();
        _ui.MenuPanel?.IsArticlesMode = articles;
        _ui.BottomBar.IsArticlesActive = articles;

        var viewport = _ui.ContentArea;
        var width = viewport.Width;
        if (_spreadActive || (articles && TryGetWideSpreadPlan(out _)))
        {
            // A wide Windows spread keeps the reader realized beside the
            // companion pane, so there is no single-pane slide to reverse.
            FinishReaderMode(articles);
            return;
        }
        if (!Config.HomeUxPreview.Enabled || viewport.Handler?.MauiContext is null
            || !double.IsFinite(width) || width <= 0 || _ui.ArticlesView is not VisualElement articleSurface
            || !MotionPreferences.PlatformPrefersMotion())
        {
            FinishReaderMode(articles);
            return;
        }

        var reading = ReadingSurface;
        var incoming = articles ? articleSurface : reading;
        var outgoing = articles ? reading : articleSurface;
        // These offsets are physical screen coordinates. In the RTL dock,
        // articles are to the left of the reading tab.
        var incomingEdge = articles ? -width : width;
#if WINDOWS
        incomingEdge *= GetWindowsHorizontalAxis(viewport);
#endif
        if (!incoming.IsVisible)
        {
            incoming.TranslationX = incomingEdge;
            incoming.IsVisible = true;
        }
        _ui.ReadingProgressIndicator?.IsVisible = false;

        var incomingStart = incoming.TranslationX;
        var outgoingStart = outgoing.TranslationX;
        if (Math.Abs(incomingStart) < ReaderTransitionTolerance
            && Math.Abs(outgoingStart + incomingEdge) < ReaderTransitionTolerance)
        {
            FinishReaderMode(articles);
            return;
        }

        // The sliding panes are only visual until the active mode settles.
        // The independent toolbar and dock stay interactive and accessible.
        _readerInteraction ??= (viewport.InputTransparent, ExcludeReaderAccessibility(viewport));
        viewport.InputTransparent = true;

        var transition = new object();
        _readerTransition = transition;
        _readerTransitionWidth = width;
        new Animation(progress =>
        {
            if (_readerTransition != transition) { return; }
            incoming.TranslationX = incomingStart * (1 - progress);
            outgoing.TranslationX = outgoingStart + (-incomingEdge - outgoingStart) * progress;
        }).Commit(viewport, ReaderModeAnimation, length: 220, easing: Easing.CubicOut, finished: (_, _) =>
        {
            if (_readerTransition != transition) { return; }
            _readerTransition = null;
            FinishReaderMode(articles);
        });
    }

#if WINDOWS
    private static double GetWindowsHorizontalAxis(VisualElement viewport)
    {
        if (viewport.Handler?.PlatformView is Microsoft.UI.Xaml.FrameworkElement { IsLoaded: true } native)
        {
            // WinUI mirrors an RTL subtree, including transforms on its children.
            var transform = native.TransformToVisual(null);
            var origin = transform.TransformPoint(new global::Windows.Foundation.Point(0, 0));
            var right = transform.TransformPoint(new global::Windows.Foundation.Point(1, 0));
            return right.X < origin.X ? -1 : 1;
        }

        return 1;
    }
#endif

    private static Action ExcludeReaderAccessibility(VisualElement viewport)
    {
#if ANDROID
        if (viewport.Handler?.PlatformView is Android.Views.View native)
        {
            // MAUI cannot clear its native descendant exclusion when both attached accessibility
            // properties are unset. Restore the exact native value, including Auto.
            var previousImportance = native.ImportantForAccessibility;
            native.ImportantForAccessibility = Android.Views.ImportantForAccessibility.NoHideDescendants;
            return () =>
            {
                if (native.PeerReference.IsValid)
                {
                    native.ImportantForAccessibility = previousImportance;
                }
            };
        }
#elif IOS || MACCATALYST
        if (viewport.Handler?.PlatformView is UIKit.UIView native)
        {
            // The UIKit mapper uses the already-hidden state as the fallback for a null value.
            var previouslyHidden = native.AccessibilityElementsHidden;
            native.AccessibilityElementsHidden = true;
            return () =>
            {
                if (native.Handle != IntPtr.Zero)
                {
                    native.AccessibilityElementsHidden = previouslyHidden;
                }
            };
        }
#endif
        var previousExclusion = AutomationProperties.GetExcludedWithChildren(viewport);
        AutomationProperties.SetExcludedWithChildren(viewport, true);
        return () => AutomationProperties.SetExcludedWithChildren(viewport, previousExclusion);
    }

    private void FinishReaderMode(bool articles, bool notify = true)
    {
        var useSpread = articles && TryGetWideSpreadPlan(out _);
        var reading = ReadingSurface;
        var handOffFocus = articles && !useSpread && reading.IsVisible && ReaderChromeFocus.HasKeyboardFocus(reading);
        reading.IsVisible = !articles || useSpread;
        reading.TranslationX = 0;
        _ui.ArticlesView.IsVisible = articles;
        if (_ui.ArticlesView is VisualElement articleSurface)
        {
            articleSurface.TranslationX = 0;
        }
        if (_ui.ReadingProgressIndicator is { } progress)
        {
            progress.IsVisible = !articles || useSpread;
        }
        if (_readerInteraction is { } previous)
        {
            _ui.ContentArea.InputTransparent = previous.InputTransparent;
            previous.RestoreAccessibility();
            _readerInteraction = null;
        }
        ApplyCompanionSpreadLayout(articles);
        if (handOffFocus && _ui.ArticlesView is VisualElement articlesElement && !ReaderChromeFocus.RestoreFocusWithin(articlesElement))
        {
            ReaderChromeFocus.RestoreFocusWithin(_ui.BottomBar as VisualElement ?? _ui.Toolbar);
        }
        if (notify) { _actions.ArticlesVisibilityChanged?.Invoke(articles); }
    }

    private bool TryGetWideSpreadPlan(out DesktopSpreadPlan plan)
    {
        if (!SupportsWideCompanionSpread)
        {
            plan = DesktopSpreadPlan.None;
            return false;
        }

        var textScale = NormalizeTextScale(PreferencesService.Instance.FontFactor) * NormalizeTextScale(SystemTextScale());
        plan = DesktopSpreadPlan.ForWidth(_ui.ContentArea.Width, textScale);
        return plan.IsActive;
    }

    private static double NormalizeTextScale(double scale) => double.IsFinite(scale) && scale > 0 ? scale : 1.0;

    private static double SystemTextScale() =>
#if WINDOWS
        SystemTextSettings.TextScaleFactor;
#elif BIBLEONSITE_UNIT_TESTS
        TestSystemTextScale?.Invoke() ?? 1.0;
#else
        1.0;
#endif

    private static Thickness MarginOf(object? element) => element is View view ? view.Margin : new Thickness();

    private static void SetMargin(object? element, Thickness margin)
    {
        if (element is View view)
        {
            view.Margin = margin;
        }
    }

    private void CaptureCompanionSpreadBaseline()
    {
        _readingBaseMargin = MarginOf(ReadingSurface);
        _articlesBaseMargin = MarginOf(_ui.ArticlesView);
        _progressBaseMargin = MarginOf(_ui.ReadingProgressIndicator);
        _bottomBarBaseMargin = MarginOf(_ui.BottomBar);
        _articlesBaseColumnCount = ColumnCountOf(_ui.ArticlesView);
    }

    private static int ColumnCountOf(IReaderArticlesSurface articles) =>
        articles.ItemsLayout is GridItemsLayout grid ? grid.Span : 1;

    private static void SetColumnCount(IReaderArticlesSurface articles, int columns)
    {
        if (articles.ItemsLayout is GridItemsLayout grid)
        {
            grid.Span = columns;
        }
    }

    /// <summary>
    /// Windows wide-window spread (#4266): scripture keeps the physical right
    /// lane and articles the physical left lane. WinUI mirrors a RTL layout's
    /// finished coordinates, so these margins are the inverse logical insets:
    /// a right inset moves the reader to the physical right, while the large
    /// article left inset becomes the physical right boundary of its left lane.
    /// </summary>
    private void ApplyCompanionSpreadLayout(bool articles)
    {
        var canSpread = TryGetWideSpreadPlan(out var plan);
        var useArticlesSpread = articles && canSpread;
        var usePerushimSpread = _ui.PerushimSheet.IsOpen && canSpread;
        var useSpread = useArticlesSpread || usePerushimSpread;
        if (!useSpread && !_spreadActive) { return; }

        if (!_spreadActive)
        {
            CaptureCompanionSpreadBaseline();
        }
        if (!useSpread)
        {
            SetMargin(ReadingSurface, _readingBaseMargin);
            SetMargin(_ui.ReadingProgressIndicator, _progressBaseMargin);
            SetMargin(_ui.BottomBar, _bottomBarBaseMargin);
            _ui.FanMenu.SetContentRightInset(0);
        }
        else
        {
            var readingInset = plan.CompanionWidth + plan.Gap;
            SetMargin(ReadingSurface, new Thickness(
                _readingBaseMargin.Left,
                _readingBaseMargin.Top,
                readingInset + _readingBaseMargin.Right,
                _readingBaseMargin.Bottom));
            SetMargin(_ui.ReadingProgressIndicator, new Thickness(
                _progressBaseMargin.Left,
                _progressBaseMargin.Top,
                readingInset + _progressBaseMargin.Right,
                _progressBaseMargin.Bottom));
            SetMargin(_ui.BottomBar, new Thickness(
                _bottomBarBaseMargin.Left,
                _bottomBarBaseMargin.Top,
                readingInset + _bottomBarBaseMargin.Right,
                _bottomBarBaseMargin.Bottom));
            _ui.FanMenu.SetContentRightInset(readingInset);
        }

        if (useArticlesSpread)
        {
            SetMargin(_ui.ArticlesView, new Thickness(
                Math.Max(0, _ui.ContentArea.Width - plan.CompanionWidth),
                _articlesBaseMargin.Top,
                _articlesBaseMargin.Right,
                _articlesBaseMargin.Bottom));
            SetColumnCount(_ui.ArticlesView, 1);
        }
        else
        {
            SetMargin(_ui.ArticlesView, _articlesBaseMargin);
            SetColumnCount(_ui.ArticlesView, _articlesBaseColumnCount);
        }

        _spreadActive = useSpread;
        _articlesSpreadActive = useArticlesSpread;
    }

    private void CancelReaderTransition()
    {
        if (_readerTransition is null) { return; }
        // Abort may synchronously invoke the old completion callback.
        _readerTransition = null;
        if (_ui.ContentArea.Handler?.MauiContext is not null)
        {
            _ui.ContentArea.AbortAnimation(ReaderModeAnimation);
        }
    }

    private void OnReaderViewportResized(object? sender, EventArgs e)
    {
        if (_readerTransition is not null)
        {
            if (Math.Abs(_ui.ContentArea.Width - _readerTransitionWidth) < ReaderTransitionTolerance) { return; }
            CancelReaderTransition();
            FinishReaderMode(IsShowingArticles);
            return;
        }

        RefreshCompanionLayout();
    }

    private void RefreshCompanionLayout()
    {
        if (IsShowingArticles)
        {
            var useSpread = TryGetWideSpreadPlan(out _);
            if (useSpread != _articlesSpreadActive)
            {
                var wasTransitioning = _readerTransition is not null;
                CancelReaderTransition();
                FinishReaderMode(true, notify: wasTransitioning);
                return;
            }
            ApplyCompanionSpreadLayout(true);
            return;
        }

        if (_ui.PerushimSheet.IsOpen || _spreadActive)
        {
            ApplyCompanionSpreadLayout(false);
        }
    }

    private void OnReaderViewportLoaded(object? sender, EventArgs e)
    {
        if (_spreadPreferences is not null) { return; }
        _spreadPreferences = PreferencesService.Instance;
        _spreadPreferences.PreferencesChanged += OnSpreadPreferencesChanged;
#if WINDOWS
        var dispatcher = _ui.ContentArea.Dispatcher;
        void OnTextScaleChanged(global::Windows.UI.ViewManagement.UISettings settings, object args) =>
            dispatcher.Dispatch(RefreshSystemTextScale);
        SystemTextSettings.TextScaleFactorChanged += OnTextScaleChanged;
        _unsubscribeSystemTextScale = () => SystemTextSettings.TextScaleFactorChanged -= OnTextScaleChanged;
#elif BIBLEONSITE_UNIT_TESTS
        TestSystemTextScaleChanged += RefreshSystemTextScale;
#endif
        OnSpreadPreferencesChanged(sender, e);
    }

    private void OnReaderViewportUnloaded(object? sender, EventArgs e)
    {
        if (_spreadPreferences is not null)
        {
            _spreadPreferences.PreferencesChanged -= OnSpreadPreferencesChanged;
            _spreadPreferences = null;
#if WINDOWS
            _unsubscribeSystemTextScale?.Invoke();
            _unsubscribeSystemTextScale = null;
#elif BIBLEONSITE_UNIT_TESTS
            TestSystemTextScaleChanged -= RefreshSystemTextScale;
#endif
        }
        if (_readerTransition is null) { return; }
        CancelReaderTransition();
        FinishReaderMode(IsShowingArticles, notify: false);
    }

    private void OnSpreadPreferencesChanged(object? sender, EventArgs e)
    {
        RefreshCompanionLayout();
        OnPerushimLayoutChanged(sender, e);
    }

#if WINDOWS || BIBLEONSITE_UNIT_TESTS
    private void RefreshSystemTextScale()
    {
        if (_spreadPreferences is not null)
        {
            OnSpreadPreferencesChanged(this, EventArgs.Empty);
        }
    }
#endif

    /// <summary>Bottom-bar chevron — toggles the perushim sheet.</summary>
    private async void OnPerushimToggleRequested(object? sender, EventArgs e)
    {
        if (!_ui.PerushimSheet.IsOpen && (IsShowingArticles || _articlesRequest is not null))
        {
            ShowReading();
        }

        var (hostHeight, availableHeight, hostWidth, dockedWidth) = MeasurePerushimSpace();
        await _ui.PerushimSheet.ToggleAsync(hostHeight, availableHeight, hostWidth, dockedWidth);
    }

    private void OnPerushimLayoutChanged(object? sender, EventArgs e)
    {
        if (!_ui.PerushimSheet.IsOpen) { return; }
        var (hostHeight, availableHeight, hostWidth, dockedWidth) = MeasurePerushimSpace();
        _ui.PerushimSheet.Resize(hostHeight, availableHeight, hostWidth, dockedWidth);
    }

    private (double HostHeight, double AvailableHeight, double HostWidth, double DockedWidth) MeasurePerushimSpace()
    {
        var hostHeight = Math.Max(0, _ui.Host.Height);
        var content = _ui.ContentArea.Bounds;
        // The content shares the sheet's bottom edge even when its top draws
        // under the toolbar. Use arranged edges so safe-area changes count.
        var top = _ui.Toolbar.IsVisible ? Math.Max(content.Top, _ui.Toolbar.Bounds.Bottom) : content.Top;
        var bottom = Math.Min(hostHeight, content.Bottom);
        const double toolbarClearance = 8;
        var hostWidth = Math.Max(0, _ui.ContentArea.Width);
        var dockedWidth = TryGetWideSpreadPlan(out var plan) ? plan.CompanionWidth : 0;
        return (hostHeight, Math.Max(0, bottom - Math.Max(0, top) - toolbarClearance), hostWidth, dockedWidth);
    }

    /// <summary>Fan open — refresh prev/next before the satellites fade in.</summary>
    private void OnFanMenuOpening(object? sender, EventArgs e) => RefreshPrevNext();

    /// <summary>
    /// The preview's navigation action opens the reader picker in either mode.
    /// The regular text action returns from articles or scrolls to the start.
    /// </summary>
    private async void OnTextModeRequested(object? sender, EventArgs e)
    {
        if (Config.HomeUxPreview.Enabled && _actions.OpenNavigationAsync is { } navigate)
        {
            await navigate();
            return;
        }
        if (IsShowingArticles || _articlesRequest is not null)
        {
            ShowReading();
        }
        else
        {
            ScrollReadingToStart();
        }
    }

    /// <summary>Return to text if needed and scroll the active chapter or reading to its start.</summary>
    internal void JumpToReadingStart()
    {
        ShowReading();
        ScrollReadingToStart();
    }

    private void ScrollReadingToStart()
    {
        if (_actions.ScrollReadingToStart is { } scroll)
        {
            scroll();
        }
        else
        {
            ScrollToStart(_ui.ReaderContent, _actions.CurrentUnit());
        }
    }

    /// <summary>Articles button — shows the current unit's articles.</summary>
    private async void OnArticlesRequested(object? sender, EventArgs e)
    {
        if (IsShowingArticles || _articlesRequest is not null) { return; }

        var request = new object();
        _articlesRequest = request;
        try
        {
            _ui.PerushimSheet.CloseImmediate();
            await _actions.ReloadArticlesAsync();
            if (_articlesRequest != request) { return; }

            IsShowingArticles = true;
            ApplyReaderMode(articles: true);
        }
#pragma warning disable S2221 // Deliberate failure boundary: articles-view transition must not crash the reader
        catch (Exception ex) //NOSONAR — articles-view transition must not crash the reader.
        {
#pragma warning restore S2221
            Console.Error.WriteLine($"[Articles] Error showing articles view: {ex}");
        }
        finally
        {
            if (_articlesRequest == request) { _articlesRequest = null; }
        }
    }

    /// <summary>Article tap — marks it and navigates to the article detail.</summary>
    private async Task OnArticleSelectedAsync(Article article)
    {
        _actions.SelectArticle(article.Id);
        try
        {
            await OpenArticle(article.Id);
        }
#pragma warning disable S2221 // Deliberate failure boundary: article navigation failure is log-only
        catch (Exception ex) //NOSONAR — article navigation failure is log-only.
        {
#pragma warning restore S2221
            Console.Error.WriteLine($"Error navigating to article: {ex.Message}");
        }
    }

    /// <summary>Fullscreen button — enters fullscreen.</summary>
    private void OnFullScreenRequested(object? sender, EventArgs e) => EnterFullScreen();

    /// <summary>Exit-fullscreen button — leaves fullscreen.</summary>
    private void OnExitFullscreenRequested(object? sender, EventArgs e) => ExitFullScreen();

    /// <summary>Enters fullscreen — hides the bars, shows the floating exit button.</summary>
    private void EnterFullScreen()
    {
        // Snap the fan closed without animation so its scrim cannot linger
        // over the fullscreen reader.
        _ui.FanMenu.ResetToClosed();

        _ui.Toolbar.IsVisible = false;
        _ui.BottomBar.IsVisible = false;
        _ui.FanMenu.IsVisible = false;
        _ui.ExitFullscreenButton.ResetPosition();
        _ui.ExitFullscreenButton.IsVisible = true;
        _actions.FullscreenStateChanged?.Invoke(true);
        RefreshCompanionLayout();
        OnPerushimLayoutChanged(this, EventArgs.Empty);
    }
}
