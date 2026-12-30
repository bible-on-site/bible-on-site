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
    private readonly IView[] _narrowSections = [];
    private readonly HomeTile[] _primaryTiles = [];
    private readonly HomeTile[] _featureBanners = [];
    private readonly HomeTile[] _secondaryTiles = [];
    private Grid[]? _wideSections;
    public AnalyticsScreen? AnalyticsScreen => AnalyticsScreens.ForPage(nameof(HomePage));

    public HomePage()
    {
        InitializeComponent();
        if (OperatingSystem.IsWindows())
        {
            _narrowSections = HomeBody.Children.SkipWhile(child => child != IndexTiles).ToArray();
            _primaryTiles = CaptureTiles(IndexTile, CalendarTile, TanahpediaTile, MasoraTile);
            _featureBanners = CaptureTiles(ParashaBanner, MoadimBanner);
            _secondaryTiles = CaptureTiles(AuthorsTile, BulletinTile, ContactTile, DonationsTile, TermsTile);
            SizeChanged += (_, _) => UpdateDesktopLayout();
        }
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
        if (OperatingSystem.IsWindows())
        {
            UpdateDesktopLayout();
        }
        else
        {
            UpdateNarrowMasoraSpan(showMasora);
        }
    }

    private void UpdateNarrowMasoraSpan(bool showMasora) =>
        Grid.SetColumnSpan(TanahpediaTile, showMasora ? 1 : 2);

    private void UpdateDesktopLayout()
    {
        var plan = HomeDesktopLayout.ForWidth(isWindows: true, Width, MasoraTile.IsVisible);
        SetContainerWidth(HomeHeader, plan);
        SetContainerWidth(HomeBody, plan);

        if (plan.IsWide)
        {
            if (_wideSections is null)
            {
                foreach (var section in _narrowSections)
                {
                    HomeBody.Children.Remove(section);
                }

                _wideSections =
                [
                    CreateWideSection(_primaryTiles, plan.PrimaryColumns, 1, plan.Primary),
                    CreateWideSection(_featureBanners, plan.FeatureColumns, 1, plan.Feature),
                    CreateWideSection(_secondaryTiles, plan.SecondaryColumns, 2, plan.Secondary),
                ];
                foreach (var section in _wideSections)
                {
                    HomeBody.Children.Add(section);
                }
            }
            else if (_wideSections[0].ColumnDefinitions.Count != plan.PrimaryColumns)
            {
                SetColumns(_wideSections[0], plan.PrimaryColumns);
                PositionTiles(_primaryTiles, plan.Primary);
            }
            return;
        }

        if (_wideSections is not null)
        {
            foreach (var tile in _primaryTiles.Concat(_featureBanners).Concat(_secondaryTiles))
            {
                DetachTile(tile.Element);
                SetPosition(tile.Element, tile.NarrowPosition);
                if (tile.NarrowParent != HomeBody)
                {
                    tile.NarrowParent.Children.Add(tile.Element);
                }
            }
            foreach (var section in _wideSections)
            {
                HomeBody.Children.Remove(section);
            }
            foreach (var section in _narrowSections)
            {
                HomeBody.Children.Add(section);
            }
            _wideSections = null;
        }
        UpdateNarrowMasoraSpan(plan.ShowMasora);
    }

    private void SetContainerWidth(VerticalStackLayout container, HomeDesktopLayout.Plan plan)
    {
        container.MaximumWidthRequest = plan.MaximumWidth;
        container.WidthRequest = plan.IsWide ? Math.Min(Width, plan.MaximumWidth) : -1;
        container.HorizontalOptions = plan.IsWide ? LayoutOptions.Center : LayoutOptions.Fill;
    }

    private static HomeTile[] CaptureTiles(params View[] tiles) =>
        tiles.Select(tile => new HomeTile(
            tile, (Layout)tile.Parent!,
            new(Grid.GetRow(tile), Grid.GetColumn(tile), Grid.GetColumnSpan(tile)))).ToArray();

    private static Grid CreateWideSection(
        HomeTile[] tiles, int columns, int rows, Func<int, HomeDesktopLayout.TilePosition> position)
    {
        var section = new Grid { ColumnSpacing = 12, RowSpacing = 20 };
        SetColumns(section, columns);
        for (var row = 0; row < rows; row++)
        {
            section.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        }
        PositionTiles(tiles, position);
        foreach (var tile in tiles.Select(tile => tile.Element))
        {
            DetachTile(tile);
            section.Children.Add(tile);
        }
        return section;
    }

    private static void SetColumns(Grid section, int columns)
    {
        section.ColumnDefinitions.Clear();
        for (var column = 0; column < columns; column++)
        {
            section.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Star });
        }
    }

    private static void PositionTiles(HomeTile[] tiles, Func<int, HomeDesktopLayout.TilePosition> position)
    {
        for (var index = 0; index < tiles.Length; index++)
        {
            SetPosition(tiles[index].Element, position(index));
        }
    }

    private static void SetPosition(View tile, HomeDesktopLayout.TilePosition position)
    {
        Grid.SetRow(tile, position.Row);
        Grid.SetColumn(tile, position.Column);
        Grid.SetColumnSpan(tile, position.ColumnSpan);
    }

    private static void DetachTile(View tile)
    {
        if (tile.Parent is Layout parent)
        {
            parent.Children.Remove(tile);
        }
    }

    private sealed record HomeTile(View Element, Layout NarrowParent, HomeDesktopLayout.TilePosition NarrowPosition);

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
