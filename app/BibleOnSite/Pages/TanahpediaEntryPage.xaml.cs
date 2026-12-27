using BibleOnSite.Controls;
using BibleOnSite.Helpers;
using BibleOnSite.Models;
using BibleOnSite.Services;
using BibleOnSite.ViewModels;

namespace BibleOnSite.Pages;

/// <summary>
/// A single Tanahpedia entry — title, entity badges, admin-authored HTML body
/// and the entry's Tanah occurrences. Synonym names resolve to their canonical
/// entry; ambiguous names show the disambiguation chooser.
/// </summary>
[QueryProperty(nameof(UniqueName), "uniqueName")]
#pragma warning disable S2333 // MAUI XAML supplies the other partial declaration and controls.
public partial class TanahpediaEntryPage : ContentPage, IAnalyticsScreenName
#pragma warning restore S2333
{
    private readonly TanahpediaEntryViewModel _viewModel;

    /// <summary>A second tap during the in-flight transition must not stack
    /// another absolute-route navigation on top of it (#2640).</summary>
    private readonly NavigationGate _backToPediaGate = new();

    public string UniqueName { get; set; } = string.Empty;

    public AnalyticsScreen? AnalyticsScreen => null;

    private readonly AnalyticsVisit<string> _analyticsVisit = new();

    public TanahpediaEntryPage()
    {
        InitializeComponent();
        _viewModel = new TanahpediaEntryViewModel();
        BindingContext = _viewModel;
        SetupFontSizeResources();
        EntryHtml.LinkTapped += OnEntryLinkTapped;
        // The in-place person trail is a page-owned Back surface: it keeps
        // the capsule Back enabled even at root stack depth (#2467).
        TopBar.BackStateProvider = () => _viewModel.HasEntryHistory;
        // Entry hops rebind this page in place - each forward hop pushes the
        // outgoing visit's offset onto its own trail frame so a Back replay
        // restores it, while forward hops open a new visit at the top (#2640).
        _viewModel.PropertyChanged += (_, e) =>
        {
            if (e.PropertyName == nameof(TanahpediaEntryViewModel.UniqueName))
            {
                if (_viewModel.LastChangeWasTrailReplay)
                {
                    _pendingScrollRestore = _scrollTrail.PopForReplay(_viewModel.UniqueName);
                }
                else
                {
                    _scrollTrail.PushOutgoing(_currentEntryName, EntryScroll.ScrollY);
                    _pendingScrollRestore = null;
                }
                _currentEntryName = _viewModel.UniqueName;
                MainThread.BeginInvokeOnMainThread(() => EntryScroll.ScrollToAsync(0, 0, false));
            }
            else if (e.PropertyName == nameof(TanahpediaEntryViewModel.HasEntryHistory))
            {
                MainThread.BeginInvokeOnMainThread(() => TopBar.RefreshBackState());
            }
            else if (e.PropertyName == nameof(TanahpediaEntryViewModel.IsLoading) && !_viewModel.IsLoading)
            {
                ReportEntryScreen();
            }
        };
    }

    private void SetupFontSizeResources()
    {
        var prefs = PreferencesService.Instance;
        UpdateFontSizeResources(prefs.ArticleFontFactor);
        // The singleton must not retain a pushed entry page - repeated entry
        // navigation would accumulate pages and native views forever (#2640).
        WeakPreferencesSubscription.Subscribe(this, prefs, page =>
            MainThread.BeginInvokeOnMainThread(() =>
                page.UpdateFontSizeResources(prefs.ArticleFontFactor)));
    }

    private void UpdateFontSizeResources(double factor)
    {
        Resources["TanahpediaFontSize"] = factor * 16;
        EntryHtml.SetDynamicResource(HtmlView.FontSizeProperty, "TanahpediaFontSize");
    }

    /// <summary>
    /// Maps the scroll offset onto the entry body (issue #2607): the anchor
    /// sweeps the measured HtmlView extent, so the title, map and family
    /// tree above and the occurrence rows below stay off the counted axis.
    /// Fresh extents each scroll keep font-size and late-layout changes
    /// honest.
    /// </summary>
    private void OnEntryScrolled(object? sender, ScrolledEventArgs e) =>
        RefreshReadingProgress(e.ScrollY);

    /// <summary>
    /// Font-size changes and relayouts of the chrome above the body shift
    /// the counted extent without scrolling — re-measure at the current
    /// offset so the bar stays honest (issue #2607).
    /// </summary>
    private void OnEntryContentSizeChanged(object? sender, EventArgs e)
    {
        // A Back replay's saved offset applies only once the restored entry
        // finished loading (the outgoing entry's late layout passes must not
        // consume it) and is tall enough to reach it.
        if (_pendingScrollRestore is { } restore &&
            !_viewModel.IsLoading && _viewModel.ShowEntry &&
            EntryScroll.ContentSize.Height - EntryScroll.Height >= restore)
        {
            _pendingScrollRestore = null;
            EntryScroll.ScrollToAsync(0, restore, false);
        }
        RefreshReadingProgress(EntryScroll.ScrollY);
    }

    private void RefreshReadingProgress(double scrollY)
    {
        if (!_viewModel.HasReadingProgress || EntryHtml.Height < 0)
        {
            // No stored units — or the body has not measured yet and any
            // extent read off it would be fabricated (issue #2607).
            return;
        }
        var top = ContentYOffset(EntryHtml);
        _viewModel.UpdateReadingProgress(
            scrollY,
            EntryScroll.Height,
            EntryScroll.ContentSize.Height,
            [(top, top + EntryHtml.Height)]);
    }

    /// <summary>Accumulated Y of an element within the ScrollView's content.</summary>
    private double ContentYOffset(VisualElement element)
    {
        double y = 0;
        VisualElement? current = element;
        while (current != null && !ReferenceEquals(current, EntryScroll.Content))
        {
            y += current.Y;
            current = current.Parent as VisualElement;
        }
        return y;
    }

    /// <summary>
    /// Hardware/system Back steps through the in-place person trail first
    /// (the same logical history pushed pages used to give), then leaves.
    /// </summary>
    protected override bool OnBackButtonPressed()
    {
        if (_viewModel.HasEntryHistory)
        {
            _viewModel.GoBackCommand.Execute(null);
            return true;
        }

        return base.OnBackButtonPressed();
    }

    /// <summary>The route-supplied name applies once: a re-appearing page
    /// (a page pushed above it popped) must not rewind an in-place hop back
    /// to the original route parameter (#2640).</summary>
    private string? _appliedRouteName;

    /// <summary>Per-visit scroll frames: a hop snapshots where the reader
    /// left the outgoing entry on its own frame, and a Back replay restores
    /// the popped visit's offset once the content lays out — the pushed page
    /// used to keep its scroll alive underneath (#2640).</summary>
    private readonly EntryScrollTrail _scrollTrail = new();
    private string _currentEntryName = string.Empty;
    private double? _pendingScrollRestore;

    protected override async void OnAppearing()
    {
        base.OnAppearing();
        _analyticsVisit.Begin();

        if (!string.Equals(_appliedRouteName, UniqueName, StringComparison.Ordinal))
        {
            _appliedRouteName = UniqueName;
            _viewModel.UniqueName = UniqueName;
        }

        if (!_viewModel.IsLoaded && !_viewModel.IsLoading)
        {
            await _viewModel.LoadAsync();
        }

        if (!_viewModel.IsLoading)
        {
            ReportEntryScreen();
        }
    }

    protected override void OnDisappearing()
    {
        _analyticsVisit.End();
        base.OnDisappearing();
    }

    private void ReportEntryScreen()
    {
        var publicName = _viewModel.IsLoaded ? _viewModel.ResolvedPublicName : null;
        _analyticsVisit.Report(_viewModel.UniqueName,
            () => AnalyticsScreens.ForPediaEntry(publicName, publicName is null ? null : _viewModel.Title));
    }

    /// <summary>
    /// Links inside the entry body: <c>/pedia/{slug}</c> hops the entry in
    /// place over the view model's trail - no pushed page per tap (#2640);
    /// <c>/929/...</c> links ride the app-link channel into the reader (#1227);
    /// everything else opens in the external browser.
    /// </summary>
    private async void OnEntryLinkTapped(object? sender, LinkTappedEventArgs e)
    {
        e.Handled = true;
        try
        {
            if (TanahpediaLinks.TryGetEntryUniqueName(e.Url, out var uniqueName))
            {
                await _viewModel.OpenEntryCommand.ExecuteAsync(uniqueName);
                return;
            }

            await AppLinkHelper.FollowHtmlLinkAsync(e.Url, Launcher.Default, ShellAppNavigator.Instance);
        }
        #pragma warning disable S2221 // Deliberate failure boundary: link navigation/launcher failure must not crash the page
        catch (Exception ex) //NOSONAR — link navigation/launcher failure must not crash the page.
        {
            #pragma warning restore S2221
            // async void - an unhandled navigation/launcher exception is a crash.
            Console.Error.WriteLine($"Tanahpedia link navigation failed for {e.Url}: {ex}");
        }
    }

    /// <summary>
    /// Opens the reader at the occurrence's perek, scrolled to the pasuk —
    /// reuses the search-reader navigation the chapter search uses.
    /// </summary>
    private async void OnOccurrenceTapped(object? sender, TappedEventArgs e)
    {
        // Tapped does not carry CommandParameter — the row's BindingContext is the item.
        if ((sender as Element)?.BindingContext is not TanahpediaOccurrenceItem item)
        {
            return;
        }

        try
        {
            var pasuk = new Pasuk { PasukNum = item.PasukNumber, Text = item.VerseText };
            var result = new PasukSearchResult(pasuk, item.PerekId, string.Empty);
            await ShellAppNavigator.Instance.GoToAsync(AppRoutes.SearchReader, false, new ShellNavigationQueryParameters
            {
                ["searchResult"] = result
            });
        }
        #pragma warning disable S2221 // Deliberate failure boundary: occurrence navigation failure alerts the user
        catch (Exception ex) //NOSONAR — occurrence navigation failure alerts the user.
        {
            #pragma warning restore S2221
            Console.Error.WriteLine($"Tanahpedia occurrence navigation failed: {ex}");
            try
            {
                await ShellAppNavigator.Instance.DisplayAlertAsync("תנכפדיה", "לא ניתן לפתוח את המקור. נסו שוב", "אישור");
            }
            #pragma warning disable S2221 // Deliberate failure boundary: a failed alert inside a dying transition is log-only
            catch (Exception alertError) //NOSONAR — a failed alert inside a dying transition is log-only.
            {
                #pragma warning restore S2221
                // The alert itself must never rethrow into the async-void handler.
                Console.Error.WriteLine($"Tanahpedia occurrence navigation alert failed: {alertError}");
            }
        }
    }

    private async void OnBackToPediaClicked(object? sender, EventArgs e)
    {
        // async void + Shell navigation: an unobserved GoToAsync exception is a
        // crash, so the route runs inside a failure boundary (#2640).
        if (Shell.Current is not { } shell)
        {
            return;
        }
        await _backToPediaGate.RunAsync(async () =>
        {
            try
            {
                var location = shell.CurrentState.Location.OriginalString;
                await ShellAppNavigator.Instance.GoToAsync(AppRoutes.FlyoutPage(AppRoutes.Tanahpedia, location));
            }
            #pragma warning disable S2221 // Deliberate failure boundary: back navigation failure alerts the user
            catch (Exception ex) //NOSONAR — back navigation failure alerts the user.
            {
                #pragma warning restore S2221
                Console.Error.WriteLine($"Tanahpedia back navigation failed: {ex}");
                try
                {
                    await ShellAppNavigator.Instance.DisplayAlertAsync("תנכפדיה", "לא ניתן לחזור כרגע. נסו שוב", "אישור");
                }
                #pragma warning disable S2221 // Deliberate failure boundary: a failed alert inside a dying transition is log-only
                catch (Exception alertError) //NOSONAR — a failed alert inside a dying transition is log-only.
                {
                    #pragma warning restore S2221
                    // The alert itself must never rethrow into the async-void handler.
                    Console.Error.WriteLine($"Tanahpedia back navigation alert failed: {alertError}");
                }
            }
        });
    }
}
