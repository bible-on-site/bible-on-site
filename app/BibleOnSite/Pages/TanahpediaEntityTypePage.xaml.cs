using BibleOnSite.Helpers;
using BibleOnSite.Services;
using BibleOnSite.ViewModels;

namespace BibleOnSite.Pages;

/// <summary>
/// A Tanahpedia category listing — entities of an entity type (or a
/// subcategory filter) with the entries that describe them, plus the optional
/// admin-authored homepage intro.
/// </summary>
[QueryProperty(nameof(CategoryKey), "key")]
[QueryProperty(nameof(EntityType), "entityType")]
[QueryProperty(nameof(Sub), "sub")]
#pragma warning disable S2333 // MAUI XAML supplies the other partial declaration and controls.
public partial class TanahpediaEntityTypePage : ContentPage, IWindowsDesktopSurface, IWindowsSearchSurface
#pragma warning restore S2333
{
    private readonly TanahpediaEntityTypeViewModel _viewModel;

    public string CategoryKey { get; set; } = string.Empty;
    public string EntityType { get; set; } = string.Empty;
    public string? Sub { get; set; }

    public TanahpediaEntityTypePage()
    {
        InitializeComponent();
        _viewModel = new TanahpediaEntityTypeViewModel();
        BindingContext = _viewModel;
        SetupFontSizeResources();
        IntroHtml.LinkTapped += OnIntroLinkTapped;
        TanahpediaSearch.OnEntrySelected = uniqueName => _ = OpenEntrySafelyAsync(uniqueName);
    }

    /// <summary>
    /// The panel's callback is a fire-and-forget Action - an async lambda
    /// would go async-void, and a route failure there is an unobserved crash.
    /// </summary>
    private async Task OpenEntrySafelyAsync(string uniqueName)
    {
        try
        {
            await _viewModel.OpenEntryCommand.ExecuteAsync(uniqueName);
        }
        #pragma warning disable S2221 // Deliberate failure boundary: entry navigation failure must not crash the page
        catch (Exception ex) //NOSONAR — entry navigation failure must not crash the page.
        {
            #pragma warning restore S2221
            Console.Error.WriteLine($"Tanahpedia entry navigation failed for {uniqueName}: {ex}");
        }
    }

    private void SetupFontSizeResources()
    {
        var prefs = PreferencesService.Instance;
        UpdateFontSizeResources(prefs.ArticleFontFactor);
        WeakPreferencesSubscription.Subscribe(this, prefs, page =>
            MainThread.BeginInvokeOnMainThread(() =>
                page.UpdateFontSizeResources(prefs.ArticleFontFactor)));
    }

    private void UpdateFontSizeResources(double factor)
    {
        Resources["TanahpediaFontSize"] = factor * 16;
        IntroHtml.SetDynamicResource(Controls.HtmlView.FontSizeProperty, "TanahpediaFontSize");
    }

    protected override async void OnAppearing()
    {
        base.OnAppearing();

        _viewModel.CategoryKey = CategoryKey;
        _viewModel.EntityType = EntityType;
        _viewModel.Sub = Sub;

        // Fresh navigation presets מה לחפש to this category (or the exact
        // subcategory); a re-appearing page keeps the deliberate choices.
        TanahpediaSearch.SetCategoryPreset(string.IsNullOrEmpty(CategoryKey) ? EntityType : CategoryKey);

        if (!_viewModel.IsLoaded && !_viewModel.IsLoading)
        {
            await _viewModel.LoadAsync();
        }
    }

    private async void OnSearchTitleClicked(object? sender, EventArgs e) //NOSONAR
    {
        await TanahpediaSearch.OpenAsync();
    }

    /// <summary>Esc and the desktop Back inputs peel the search overlay (or its
    /// filter sheet) before navigation (#2766).</summary>
    bool IWindowsDesktopSurface.DismissTopmostSurface() => TanahpediaSearch.HandleBack();

    void IWindowsDesktopSurface.FocusInitialElement()
    {
        // Same guard as the readers: an open search overlay owns focus —
        // refocused initial focus must not yank it back to the hamburger.
        if (!TanahpediaSearch.IsSearchOpen)
        {
            Controls.SharedTopBar.FocusNavigationButton(this);
        }
    }

    /// <summary>Ctrl+F opens the scoped Tanahpedia search (#2766).</summary>
    Task IWindowsSearchSurface.OpenDesktopSearchAsync() => TanahpediaSearch.OpenAsync();

    protected override bool OnBackButtonPressed()
    {
        if (TanahpediaSearch.HandleBack())
        {
            return true;
        }
        return base.OnBackButtonPressed();
    }

    /// <summary>
    /// Links inside the intro content: <c>/pedia/{slug}</c> routes in-app;
    /// <c>/929/...</c> links ride the app-link channel into the reader (#1227);
    /// everything else opens in the external browser.
    /// </summary>
    private async void OnIntroLinkTapped(object? sender, Controls.LinkTappedEventArgs e)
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
}
