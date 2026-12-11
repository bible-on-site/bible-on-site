using System.Globalization;
using System.Text.Json;
using BibleOnSite.Helpers;
using BibleOnSite.Models;
using BibleOnSite.Services;
using SQLite;

namespace BibleOnSite.Pages;

/// <summary>Native home screen with a featured perek and shortcuts to learning destinations.</summary>
#pragma warning disable S2333 // The MAUI XAML compiler generates the other half of this page.
public partial class HomePage : ContentPage, IAnalyticsScreenName, IWindowsDesktopSurface, IWindowsSearchSurface
#pragma warning restore S2333
{
    private int _featuredPerekId;
    private bool _isLastLearnt;
    private bool _loading;
    public AnalyticsScreen? AnalyticsScreen => new("Home", nameof(HomePage));

    public HomePage()
    {
        InitializeComponent();
        TodayLabel.Text = HebrewDateHelper.GetTodayLearningDate().ToString("dddd", CultureInfo.GetCultureInfo("he-IL"));
#if ANDROID || IOS
        var statusBar = new CommunityToolkit.Maui.Behaviors.StatusBarBehavior
        {
            ApplyOn = CommunityToolkit.Maui.Behaviors.StatusBarApplyOn.OnPageNavigatedTo
        };
        statusBar.SetBinding(CommunityToolkit.Maui.Behaviors.StatusBarBehavior.StatusBarColorProperty,
            new Binding(nameof(BackgroundColor), source: this));
        statusBar.SetAppTheme(CommunityToolkit.Maui.Behaviors.StatusBarBehavior.StatusBarStyleProperty,
            CommunityToolkit.Maui.Core.StatusBarStyle.DarkContent,
            CommunityToolkit.Maui.Core.StatusBarStyle.LightContent);
        Behaviors.Add(statusBar);
#endif
    }

    protected override async void OnAppearing()
    {
        base.OnAppearing();
        StarterService.Instance.StarterDataChanged += OnStarterDataChanged;
        PreferencesService.Instance.PreferencesChanged += OnPreferencesChanged;
        UpdateMasoraVisibility();
        if (AppLinkHelper.PendingTarget is not null && Shell.Current is AppShell shell)
        {
            await shell.OpenHomeUxAppLinkAsync();
            if (shell.CurrentPage != this) { return; }
        }
        await LoadFeaturedPerekAsync();
    }

    protected override void OnDisappearing()
    {
        PreferencesService.Instance.PreferencesChanged -= OnPreferencesChanged;
        StarterService.Instance.StarterDataChanged -= OnStarterDataChanged;
        base.OnDisappearing();
    }

    private async Task LoadFeaturedPerekAsync()
    {
        if (_loading) { return; }
        _loading = true;
        HomeError.IsVisible = false;
        try
        {
            var catalog = PerekDataService.Instance;
            await catalog.LoadAsync();
            var preferences = PreferencesService.Instance;
            (Perek? Perek, bool IsLastLearnt) GetSelection() =>
                catalog.GetHomePerek(preferences.PerekToLoad, preferences.LastLearntPerek);
            while (true)
            {
                var selection = GetSelection();
                var perek = selection.Perek
                    ?? throw new InvalidOperationException("The featured chapter is absent from the catalog.");
                if (perek.PerekId == _featuredPerekId && selection.IsLastLearnt == _isLastLearnt)
                {
                    UpdateFeaturedArticleCount();
                    FeaturedPerekCard.IsEnabled = true;
                    return;
                }

                FeaturedPerekCard.IsEnabled = false;
                // A preference sync or a reader visit can change the selection during the load.
                List<Pasuk> verses;
                try
                {
                    verses = await catalog.LoadPasukimAsync(perek.PerekId);
                }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or InvalidDataException
                    or SQLiteException or JsonException or InvalidOperationException && selection != GetSelection())
                {
                    continue;
                }
                if (selection != GetSelection())
                {
                    continue;
                }

                _featuredPerekId = perek.PerekId;
                _isLastLearnt = selection.IsLastLearnt;
                FeaturedHeading.Text = _isLastLearnt ? "הפרק האחרון שלמדתי" : "הפרק היומי";
                DailyCaption.IsVisible = !_isLastLearnt;
                FeaturedAction.Text = _isLastLearnt ? "המשך לימוד" : "לפרק של היום";
                FeaturedSource.Text = catalog.GetPerekSource(perek.PerekId);
                var announcement = _isLastLearnt ? "המשך לימוד בפרק האחרון" : "פתיחת הפרק היומי";
                SemanticProperties.SetDescription(FeaturedPerekCard, $"{announcement}, {FeaturedSource.Text}");
                FeaturedGlyph.Text = perek.PerekNumber.ToHebrewLetters();
                FeaturedTitle.Text = perek.Header;
                FeaturedTitle.IsVisible = !string.IsNullOrWhiteSpace(perek.Header);
                VerseCount.Text = $"{verses.Count} פסוקים";
                UpdateFeaturedArticleCount();
                FeaturedPerekCard.IsEnabled = true;
                SearchIndexService.NotifyStartupSettled();
#if E2E_COVERAGE
                AppContext.SetSwitch("BibleOnSite.E2eCoverage.StartupReady", true);
#endif
                return;
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or InvalidDataException
            or SQLiteException or JsonException or InvalidOperationException)
        {
            Console.Error.WriteLine($"[Home] Featured chapter load failed: {ex}");
            _featuredPerekId = 0;
            FeaturedSource.Text = "הפרק אינו זמין";
            FeaturedGlyph.Text = string.Empty;
            FeaturedTitle.IsVisible = false;
            VerseCount.Text = "פסוקים";
            ArticleCount.Text = "מאמרים";
            FeaturedPerekCard.IsEnabled = false;
            HomeError.IsVisible = true;
        }
        finally { _loading = false; }
    }

    private void OnStarterDataChanged(object? sender, EventArgs e) =>
        MainThread.BeginInvokeOnMainThread(UpdateFeaturedArticleCount);

    private void OnPreferencesChanged(object? sender, EventArgs e) =>
        MainThread.BeginInvokeOnMainThread(async () =>
        {
            UpdateMasoraVisibility();
            await LoadFeaturedPerekAsync();
        });

    private void UpdateMasoraVisibility()
    {
        var showMasora = PreferencesService.Instance.MasoraMenuEnabled;
        MasoraTile.IsVisible = showMasora;
        Grid.SetColumnSpan(TanahpediaTile, showMasora ? 1 : 2);
    }

    private void UpdateFeaturedArticleCount()
    {
        if (_featuredPerekId == 0) { return; }
        var starter = StarterService.Instance;
        var label = _isLastLearnt ? "מאמרים" : "מאמרים היום";
        ArticleCount.Text = starter.IsLoaded
            ? $"{starter.GetDailyPerekArticlesCount(_featuredPerekId)} {label}"
            : "מאמרים בחיבור לרשת";
    }

    protected override bool OnBackButtonPressed() => DismissIndex() || base.OnBackButtonPressed();

    bool IWindowsDesktopSurface.DismissTopmostSurface() => DismissIndex();
    bool IWindowsDesktopSurface.FocusInitialElement() => GlobalSearch.Focus();
    Task IWindowsSearchSurface.OpenDesktopSearchAsync() => OpenAsync(nameof(HomeSearchPage));

    private bool DismissIndex()
    {
        if (!HomeIndexPicker.IsVisible) { return false; }
        HomeIndexPicker.Hide();
        return true;
    }

    private static Task OpenAsync(string route) => ShellAppNavigator.Instance.GoToAsync(route);
    private async void OnGlobalSearchTapped(object? sender, TappedEventArgs e) =>
        await OpenAsync(nameof(HomeSearchPage));
    private async void OnFeaturedPerekTapped(object? sender, TappedEventArgs e) =>
        await OpenAsync($"{AppRoutes.CalendarReader}?perekId={_featuredPerekId}");
    private void OnIndexTapped(object? sender, TappedEventArgs e) => HomeIndexPicker.Show(Math.Max(1, _featuredPerekId));
    private async void OnIndexPerekSelected(int perekId) =>
        await OpenAsync($"{AppRoutes.CalendarReader}?perekId={perekId}");
    private async void OnCalendarTapped(object? sender, TappedEventArgs e) => await OpenAsync(AppRoutes.LearningCalendar);
    private async void OnAuthorsTapped(object? sender, TappedEventArgs e) => await OpenAsync(AppRoutes.Authors);
    private async void OnPreferencesClicked(object? sender, EventArgs e) => await OpenAsync(AppRoutes.Preferences);
    private async void OnDestinationTapped(object? sender, TappedEventArgs e)
    {
        _ = sender; // The XAML activation carries the destination in its parameter.
        if (e.Parameter is string route) { await OpenAsync(route); }
    }
    private async void OnRetryClicked(object? sender, EventArgs e) => await LoadFeaturedPerekAsync();
}
