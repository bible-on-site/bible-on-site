using System.Globalization;
using System.Text.Json;
using BibleOnSite.Helpers;
using BibleOnSite.Services;
using SQLite;

namespace BibleOnSite.Pages;

/// <summary>Native home screen with the daily schedule and shortcuts to learning destinations.</summary>
#pragma warning disable S2333 // The MAUI XAML compiler generates the other half of this page.
public partial class HomePage : ContentPage, IAnalyticsScreenName, IWindowsDesktopSurface, IWindowsSearchSurface
#pragma warning restore S2333
{
    private int _dailyPerekId;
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
        await LoadDailyPerekAsync();
    }

    protected override void OnDisappearing()
    {
        PreferencesService.Instance.PreferencesChanged -= OnPreferencesChanged;
        StarterService.Instance.StarterDataChanged -= OnStarterDataChanged;
        base.OnDisappearing();
    }

    private async Task LoadDailyPerekAsync()
    {
        if (_loading) { return; }
        _loading = true;
        HomeError.IsVisible = false;
        try
        {
            var catalog = PerekDataService.Instance;
            await catalog.LoadAsync();
            var perekId = catalog.GetTodaysPerekId();
            var perek = catalog.GetPerek(perekId)
                ?? throw new InvalidOperationException("The daily chapter is absent from the catalog.");
            var verses = await catalog.LoadPasukimAsync(perekId);
            _dailyPerekId = perekId;
            DailySource.Text = catalog.GetPerekSource(perekId);
            DailyGlyph.Text = perek.PerekNumber.ToHebrewLetters();
            DailyTitle.Text = perek.Header;
            DailyTitle.IsVisible = !string.IsNullOrWhiteSpace(perek.Header);
            VerseCount.Text = $"{verses.Count} פסוקים";
            UpdateDailyArticleCount();
            DailyPerekCard.IsEnabled = true;
            SearchIndexService.NotifyStartupSettled();
#if E2E_COVERAGE
            AppContext.SetSwitch("BibleOnSite.E2eCoverage.StartupReady", true);
#endif
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or InvalidDataException
            or SQLiteException or JsonException or InvalidOperationException)
        {
            Console.Error.WriteLine($"[Home] Daily chapter load failed: {ex}");
            _dailyPerekId = 0;
            DailySource.Text = "הפרק היומי";
            DailyGlyph.Text = string.Empty;
            DailyTitle.IsVisible = false;
            VerseCount.Text = "פסוקים";
            ArticleCount.Text = "מאמרים";
            DailyPerekCard.IsEnabled = false;
            HomeError.IsVisible = true;
        }
        finally { _loading = false; }
    }

    private void OnStarterDataChanged(object? sender, EventArgs e) =>
        MainThread.BeginInvokeOnMainThread(UpdateDailyArticleCount);

    private void OnPreferencesChanged(object? sender, EventArgs e) =>
        MainThread.BeginInvokeOnMainThread(UpdateMasoraVisibility);

    private void UpdateMasoraVisibility()
    {
        var showMasora = PreferencesService.Instance.MasoraMenuEnabled;
        MasoraTile.IsVisible = showMasora;
        Grid.SetColumnSpan(TanahpediaTile, showMasora ? 1 : 2);
    }

    private void UpdateDailyArticleCount()
    {
        if (_dailyPerekId == 0) { return; }
        var starter = StarterService.Instance;
        ArticleCount.Text = starter.IsLoaded
            ? $"{starter.GetDailyPerekArticlesCount(_dailyPerekId)} מאמרים היום"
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
    private async void OnDailyPerekTapped(object? sender, TappedEventArgs e) =>
        await OpenAsync($"{AppRoutes.CalendarReader}?perekId={_dailyPerekId}");
    private void OnIndexTapped(object? sender, TappedEventArgs e) => HomeIndexPicker.Show(Math.Max(1, _dailyPerekId));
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
    private async void OnRetryClicked(object? sender, EventArgs e) => await LoadDailyPerekAsync();
}
