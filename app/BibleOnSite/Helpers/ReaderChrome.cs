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

    bool IsVisible { get; set; }
}

/// <summary>
/// The perushim bottom-sheet surface shared by the readers — the contract
/// <see cref="Controls.PerushimSheet"/> already satisfies.
/// </summary>
public interface IReaderPerushimSheetSurface
{
    bool IsOpen { get; }

    /// <summary>Raised whenever the sheet's open state changes (toggle, pan-dismiss).</summary>
    event EventHandler<bool>? IsOpenChanged;

    /// <summary>Toggles the sheet open/closed with a slide animation.</summary>
    Task ToggleAsync(double hostHeight, double maxExpandedHeight);

    /// <summary>Fits the open sheet to the current reader layout.</summary>
    void Resize(double hostHeight, double maxExpandedHeight);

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
    private object? _articlesRequest;

    public ReaderChrome(ReaderChromeSurfaces surfaces, ReaderChromeActions actions)
    {
        _ui = surfaces;
        _actions = actions;
        if (Config.HomeUxPreview.Enabled) { _ui.FanMenu.IsVisible = false; }

        _ui.BottomBar.PerushimToggleRequested += OnPerushimToggleRequested;
        _ui.BottomBar.TextModeRequested += OnTextModeRequested;
        _ui.BottomBar.ReadingRequested += (_, _) => ShowReading();
        _ui.BottomBar.ArticlesRequested += OnArticlesRequested;
        _ui.BottomBar.FullScreenRequested += OnFullScreenRequested;
        _ui.PerushimSheet.IsOpenChanged += (_, isOpen) => _ui.BottomBar.IsPerushimOpen = isOpen;
        _ui.Host.SizeChanged += OnPerushimLayoutChanged;
        _ui.ContentArea.SizeChanged += OnPerushimLayoutChanged;
        _ui.Toolbar.SizeChanged += OnPerushimLayoutChanged;
        _ui.FanMenu.Opening += OnFanMenuOpening;
        _ui.ExitFullscreenButton.ExitRequested += OnExitFullscreenRequested;
        _ui.ArticlesView.ArticleSelected += async (_, article) => await OnArticleSelectedAsync(article);
    }

    /// <summary>Whether the articles view currently replaces the reading content.</summary>
    public bool IsShowingArticles { get; private set; }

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
        _ui.ExitFullscreenButton.IsVisible = false;
        _ui.Toolbar.IsVisible = true;
        _ui.BottomBar.IsVisible = true;
        _ui.FanMenu.IsVisible = !Config.HomeUxPreview.Enabled;
        _actions.FullscreenStateChanged?.Invoke(false);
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

        _ui.ArticlesView.IsVisible = false;
        _ui.ReaderContent.IsVisible = true;
        _ui.ReadingProgressIndicator?.IsVisible = true;

        _ui.MenuPanel?.IsArticlesMode = false;
        _ui.BottomBar.IsArticlesActive = false;
        _actions.ArticlesVisibilityChanged?.Invoke(false);
    }

    /// <summary>Bottom-bar chevron — toggles the perushim sheet.</summary>
    private async void OnPerushimToggleRequested(object? sender, EventArgs e)
    {
        var (hostHeight, availableHeight) = MeasurePerushimSpace();
        await _ui.PerushimSheet.ToggleAsync(hostHeight, availableHeight);
    }

    private void OnPerushimLayoutChanged(object? sender, EventArgs e)
    {
        if (!_ui.PerushimSheet.IsOpen) { return; }
        var (hostHeight, availableHeight) = MeasurePerushimSpace();
        _ui.PerushimSheet.Resize(hostHeight, availableHeight);
    }

    private (double HostHeight, double AvailableHeight) MeasurePerushimSpace()
    {
        var hostHeight = Math.Max(0, _ui.Host.Height);
        var content = _ui.ContentArea.Bounds;
        // The content shares the sheet's bottom edge even when its top draws
        // under the toolbar. Use arranged edges so safe-area changes count.
        var top = _ui.Toolbar.IsVisible ? Math.Max(content.Top, _ui.Toolbar.Bounds.Bottom) : content.Top;
        var bottom = Math.Min(hostHeight, content.Bottom);
        const double toolbarClearance = 8;
        return (hostHeight, Math.Max(0, bottom - Math.Max(0, top) - toolbarClearance));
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
            _ui.ReaderContent.IsVisible = false;
            _ui.ArticlesView.IsVisible = true;
            // The reading-position hairline belongs to the hidden content —
            // leaving it drawn painted it over the article cards (#3364).
            _ui.ReadingProgressIndicator?.IsVisible = false;

            // The menu now serves the article catalogue — only הסתר שם השם
            // applies there (#3401). Set only after the swap so a failed
            // load leaves the scripture menu untouched.
            _ui.MenuPanel?.IsArticlesMode = true;
            _ui.BottomBar.IsArticlesActive = true;
            _actions.ArticlesVisibilityChanged?.Invoke(true);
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
    }
}
