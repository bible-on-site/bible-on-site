namespace BibleOnSite.Controls;

using BibleOnSite.Helpers;
using BibleOnSite.Config;

/// <summary>
/// The reader's notched bottom bar — perushim chevron, text-mode, articles
/// (with count badge) and fullscreen buttons — shared by the perek, parasha
/// and masora readers so the layer cannot drift.
/// </summary>
#pragma warning disable S2333 // MAUI XAML generates the other partial declaration.
public partial class ReaderBottomBar : Grid, IReaderBottomBarSurface
#pragma warning restore S2333
{
    private const double DockSquare = 72;
    private const double DockModeWidth = DockSquare * 1.75;
    private const string ReadingLabel = "הפרק ומפרשיו";
    private const string ArticlesLabel = "מאמרי הפרק";
#if WINDOWS
    // Windows keeps the descriptive captions at 100% and reflows to concise
    // labels when accessibility text scaling needs the fixed dock's slack.
    private const string NavigationFullDockText = "ניווט\nבתנ\"ך";
    private const string PerushimFullDockText = "בחירת\nפירושים";
    private const string ReadingFullDockText = "הפרק\nומפרשיו";
    private const string ArticlesFullDockText = "מאמרי\nהפרק";
    private const string NavigationDockText = "ניווט";
    private const string PerushimDockText = "פירושים";
    private const string ReadingDockText = "הפרק";
    private const string ArticlesDockText = "מאמרים";
#else
    private const string NavigationDockText = "ניווט\nבתנ\"ך";
    private const string PerushimDockText = "בחירת\nפירושים";
    private const string ReadingDockText = "הפרק\nומפרשיו";
    private const string ArticlesDockText = "מאמרי\nהפרק";
#endif

    private Button? _previewNavigation;
    private Button? _previewReading;
    private Button? _previewPerushim;
    private Button? _previewArticles;
    private Button? _previewFullscreen;
    private Border? _previewModeSegments;
    private Border? _previewArticleBadge;
#if WINDOWS
    private Windows.UI.ViewManagement.UISettings? _textSettings;
    private bool _textScaleListening;
#endif
    private Border? _previewSurface;
    private Label? _previewArticleCount;

#pragma warning disable S3264 // Subscribed by the reader pages' code-behind; Codacy's per-file analysis misses them.
    /// <summary>Perushim chevron tapped — the page toggles the perushim sheet.</summary>
    public event EventHandler? PerushimToggleRequested;

    /// <summary>Text-mode button tapped.</summary>
    public event EventHandler? TextModeRequested;

    /// <summary>The reading segment requests the chapter and commentary view.</summary>
    public event EventHandler? ReadingRequested;

    /// <summary>The articles button requests the article list for the current reading.</summary>
    public event EventHandler? ArticlesRequested;

    /// <summary>Fullscreen button tapped — the page enters fullscreen.</summary>
    public event EventHandler? FullScreenRequested;
#pragma warning restore S3264

    public static readonly BindableProperty ArticlesBadgeCountProperty =
        BindableProperty.Create(nameof(ArticlesBadgeCount), typeof(int), typeof(ReaderBottomBar), 0,
            propertyChanged: (bindable, _, value) => ((ReaderBottomBar)bindable).ApplyBadgeCount((int)value));

    /// <summary>Article count shown on the badge; 0 or less hides it.</summary>
    public int ArticlesBadgeCount
    {
        get => (int)GetValue(ArticlesBadgeCountProperty);
        set => SetValue(ArticlesBadgeCountProperty, value);
    }

    public static readonly BindableProperty IsPerushimOpenProperty =
        BindableProperty.Create(nameof(IsPerushimOpen), typeof(bool), typeof(ReaderBottomBar), false,
            propertyChanged: (bindable, _, value) => ((ReaderBottomBar)bindable).ApplyPerushimState((bool)value));

    /// <summary>Whether the perushim sheet is open — flips the chevron glyph.</summary>
    public bool IsPerushimOpen
    {
        get => (bool)GetValue(IsPerushimOpenProperty);
        set => SetValue(IsPerushimOpenProperty, value);
    }

    public static readonly BindableProperty IsArticlesActiveProperty =
        BindableProperty.Create(nameof(IsArticlesActive), typeof(bool), typeof(ReaderBottomBar), false,
            propertyChanged: (bindable, _, value) => ((ReaderBottomBar)bindable).ApplyArticlesState((bool)value));

    /// <summary>Whether the articles view is shown — tints the articles button.</summary>
    public bool IsArticlesActive
    {
        get => (bool)GetValue(IsArticlesActiveProperty);
        set => SetValue(IsArticlesActiveProperty, value);
    }

    public ReaderBottomBar()
    {
        DebugLog.Write("[Startup] ReaderBottomBar InitializeComponent");
        InitializeComponent();
        DebugLog.Write("[Startup] ReaderBottomBar XAML initialized");
        if (HomeUxPreview.Enabled) { ConfigurePreviewDock(); }
        // The bar fill is resolved from the requested theme inside
        // BottomBarDrawable.Draw — repaint it when the theme flips (#2601).
        if (Microsoft.Maui.Controls.Application.Current is { } app)
        {
            // Loaded/Unloaded so a re-presented bar re-subscribes and repaints
            // with the theme that is active then.
            Loaded += (_, _) =>
            {
                app.RequestedThemeChanged += OnAppRequestedThemeChanged;
                BarSurface.Invalidate();
            };
            Unloaded += (_, _) => app.RequestedThemeChanged -= OnAppRequestedThemeChanged;
        }
        DebugLog.Write("[Startup] ReaderBottomBar constructed");
    }

    private void OnAppRequestedThemeChanged(object? sender, AppThemeChangedEventArgs e) =>
        BarSurface.Invalidate();

    /// <summary>Returns keyboard focus to the visible perushim entry point.</summary>
    public void FocusPerushimToggle()
    {
        var target = _previewPerushim ?? PerushimChevronButton;
        if (!IsVisible || !target.IsVisible)
        {
            return;
        }

#if WINDOWS
        // The sheet's disappearing close control is native-focused while MAUI
        // may still consider the persistent entry point focused. Native focus
        // is the authoritative repair on Windows; managed Focus is the fallback.
        if (target.Handler?.PlatformView is Microsoft.UI.Xaml.UIElement native
            && native.Focus(Microsoft.UI.Xaml.FocusState.Keyboard))
        {
            return;
        }
#endif
        target.Focus();
    }

    private void ApplyBadgeCount(int count)
    {
        if (_previewArticles is { } preview && _previewArticleBadge is { } badge && _previewArticleCount is { } label)
        {
            badge.IsVisible = count > 0 && !IsArticlesActive;
            label.Text = count.ToString();
            SemanticProperties.SetDescription(preview, IsArticlesActive ? $"{ArticlesLabel}, נבחר"
                : count > 0 ? $"{ArticlesLabel}, {count} מאמרים" : ArticlesLabel);
        }
        ArticlesBadge.IsVisible = count > 0;
        if (count > 0)
        {
            ArticlesBadgeLabel.Text = count.ToString();
        }
    }

    private void ApplyPerushimState(bool isOpen)
    {
        ApplyPreviewDockState();
        PerushimChevronButton.Text = isOpen
            ? Fonts.FluentUI.chevron_down_24_regular
            : Fonts.FluentUI.chevron_up_24_regular;
    }

    private void ApplyArticlesState(bool isActive)
    {
        ApplyPreviewDockState();
        // The shared selected face marks the active articles action the same
        // way the preview dock marks its selected action — CompactIconSelected
        // keeps the FluentIcons glyph and 44dp target that Selected would drop.
        ArticlesButton.Style = isActive ? AppButtonStyles.CompactIconSelected : AppButtonStyles.CompactIcon;
    }

    private void ConfigurePreviewDock()
    {
        HeightRequest = ReaderSafeArea.BottomBarHeight;
        Loaded += (_, _) =>
        {
            for (Element? ancestor = Parent; ancestor is not null; ancestor = ancestor.Parent)
            {
                if (ancestor is ContentPage page)
                {
                    page.Resources["BottomBarTotalHeight"] = Math.Max(ReaderSafeArea.BottomBarHeight, HeightRequest);
                    break;
                }
            }
        };
        _previewNavigation = PreviewSquare(NavigationDockText, "TextButton", Fonts.FluentUI.library_24_regular, OnTextButtonClicked);
        SemanticProperties.SetDescription(_previewNavigation, "ניווט בתנ\"ך ובחירת ספר ופרק");
        _previewPerushim = PreviewSquare(PerushimDockText, "PerushimChevronButton",
            Fonts.FluentUI.text_bullet_list_square_24_regular, OnPerushimChevronClicked);
        SemanticProperties.SetDescription(_previewPerushim, "בחירת הפירושים שיוצגו לצד הפסוקים");

        // Widths are minimums: Windows scales them with the accessibility text
        // factor below, while the compact 72/126-dip dock is unchanged at 100%.
        var actions = new HorizontalStackLayout { Spacing = 8, Padding = 6 };
        actions.Add(_previewNavigation);
        _previewModeSegments = CreatePreviewModes();
        actions.Add(_previewModeSegments);
        actions.Add(_previewPerushim);
#if WINDOWS
        // The preview dock replaced the legacy notched bar without preserving
        // its visible fullscreen action. Keyboard F11 alone is not desktop
        // discoverability, so Windows keeps a labelled pointer action too.
        _previewFullscreen = PreviewSquare("מסך מלא", "FullScreenButton",
            Fonts.FluentUI.full_screen_maximize_24_regular, OnFullScreenClicked);
        SemanticProperties.SetDescription(_previewFullscreen, "מסך מלא");
        ToolTipProperties.SetText(_previewFullscreen, "מסך מלא (F11)");
        actions.Add(_previewFullscreen);
        ConfigureDockTextScaling();
#endif
        var surface = new Border
        {
            AutomationId = "ReaderDockSurface",
            Content = actions,
            HorizontalOptions = LayoutOptions.Center,
            VerticalOptions = LayoutOptions.End,
            Margin = new Thickness(0, 0, 0, 10),
            StrokeThickness = 1,
            StrokeShape = new Microsoft.Maui.Controls.Shapes.RoundRectangle { CornerRadius = 30 },
            Shadow = new Shadow { Brush = Brush.Black, Offset = new Point(0, 4), Radius = 16, Opacity = 0.10f }
        };
        surface.SetAppThemeColor(BackgroundColorProperty, Colors.White, Color.FromArgb("#1D2D43"));
        surface.SetAppTheme<Brush>(Border.StrokeProperty,
            new SolidColorBrush(Color.FromArgb("#D7E1F2")), new SolidColorBrush(Color.FromArgb("#334B6C")));
        _previewSurface = surface;
        ActionCapsule.Children.Clear();
        ActionCapsule.Add(surface);
        ApplyPreviewDockState();
    }

#if WINDOWS
    private void ConfigureDockTextScaling()
    {
        _textSettings = new Windows.UI.ViewManagement.UISettings();
        Loaded += (_, _) =>
        {
            AttachDockTextScaleListener();
            if (_textSettings is not null)
            {
                ApplyDockTextScale(_textSettings.TextScaleFactor);
            }
        };
        Unloaded += (_, _) =>
        {
            if (_textSettings is not null && _textScaleListening)
            {
                _textSettings.TextScaleFactorChanged -= OnDockTextScaleFactorChanged;
                _textScaleListening = false;
            }
        };
        AttachDockTextScaleListener();
        ApplyDockTextScale(_textSettings.TextScaleFactor);
    }

    private void AttachDockTextScaleListener()
    {
        if (_textSettings is not null && !_textScaleListening)
        {
            _textSettings.TextScaleFactorChanged += OnDockTextScaleFactorChanged;
            _textScaleListening = true;
        }
    }

    private void OnDockTextScaleFactorChanged(Windows.UI.ViewManagement.UISettings sender, object args) =>
        Dispatcher.Dispatch(() => ApplyDockTextScale(sender.TextScaleFactor));

    /// <summary>
    /// WinUI scales the caption ink without scaling MAUI's measured tile slots.
    /// Grow the slots as far as the authored 560-dip dock can absorb; concise
    /// captions keep the remaining slack sufficient at the maximum text size.
    /// </summary>
    private void ApplyDockTextScale(double textScaleFactor)
    {
        var scale = Math.Clamp(textScaleFactor, 1, 1.45);
        var compact = scale > 1.001;
        if (_previewNavigation is not null)
        {
            _previewNavigation.Text = compact ? NavigationDockText : NavigationFullDockText;
        }
        if (_previewPerushim is not null)
        {
            _previewPerushim.Text = compact ? PerushimDockText : PerushimFullDockText;
        }
        if (_previewReading is not null)
        {
            _previewReading.Text = compact ? ReadingDockText : ReadingFullDockText;
        }
        if (_previewArticles is not null)
        {
            _previewArticles.Text = compact ? ArticlesDockText : ArticlesFullDockText;
        }
        foreach (var button in new[] { _previewNavigation, _previewPerushim, _previewFullscreen }.OfType<Button>())
        {
            button.MinimumWidthRequest = DockSquare * scale;
        }
        if (_previewModeSegments is not null)
        {
            _previewModeSegments.MinimumWidthRequest = DockModeWidth * scale;
        }
    }
#endif

    private Border CreatePreviewModes()
    {
        _previewReading = PreviewMode(ReadingDockText, "ReadingTabButton",
            Fonts.FluentUI.book_open_24_regular, OnReadingButtonClicked);
        _previewArticles = PreviewMode(ArticlesDockText, "ArticlesButton",
            Fonts.FluentUI.document_24_regular, OnArticlesButtonClicked);
        ToolTipProperties.SetText(_previewReading, ReadingLabel);
        ToolTipProperties.SetText(_previewArticles, ArticlesLabel);

        _previewArticleCount = new Label { FontSize = 10, FontAttributes = FontAttributes.Bold, TextColor = Colors.White };
        _previewArticleBadge = new Border
        {
            Content = _previewArticleCount,
            BackgroundColor = Color.FromArgb("#2866E7"),
            StrokeThickness = 0,
            StrokeShape = new Microsoft.Maui.Controls.Shapes.RoundRectangle { CornerRadius = 9 },
            Padding = new Thickness(4, 0),
            HorizontalOptions = LayoutOptions.End,
            VerticalOptions = LayoutOptions.Start,
            Margin = new Thickness(3, 2),
            InputTransparent = true,
            IsVisible = false,
            AutomationId = "ReaderArticlesCount",
        };
        AutomationProperties.SetIsInAccessibleTree(_previewArticleBadge, false);
        var articles = new Grid { Children = { _previewArticles, _previewArticleBadge } };
        var tabs = new Grid { ColumnDefinitions = [new(GridLength.Star), new(GridLength.Star)], ColumnSpacing = 2 };
        tabs.Add(_previewReading, 0, 0);
        tabs.Add(articles, 1, 0);
        var modes = new Border
        {
            AutomationId = "ReaderModeSegments",
            MinimumWidthRequest = DockModeWidth,
            MinimumHeightRequest = DockSquare,
            Padding = 3,
            Content = tabs,
            StrokeThickness = 1,
            StrokeShape = new Microsoft.Maui.Controls.Shapes.RoundRectangle { CornerRadius = 20 },
        };
        modes.SetAppThemeColor(BackgroundColorProperty, Color.FromArgb("#E8F0FA"), AppButtonStyles.SurfaceDark);
        modes.SetAppTheme<Brush>(Border.StrokeProperty,
            new SolidColorBrush(AppButtonStyles.StrokeLight), new SolidColorBrush(AppButtonStyles.StrokeDark));
        return modes;
    }

    /// <summary>The floating surface that actually covers the reader content.</summary>
    internal Border? VisiblePreviewSurface => IsVisible && Opacity > 0 ? _previewSurface : null;

    private static Button PreviewSquare(string text, string id, string glyph, EventHandler tapped)
    {
        var icon = new FontImageSource { Glyph = glyph, FontFamily = "FluentIcons", Size = 24, FontAutoScalingEnabled = false };
        icon.SetAppThemeColor(FontImageSource.ColorProperty, AppButtonStyles.InkLight, AppButtonStyles.InkDark);
        var button = new Button
        {
            Text = text, AutomationId = id, Style = AppButtonStyles.Secondary,
            MinimumWidthRequest = DockSquare, MinimumHeightRequest = DockSquare, CornerRadius = 20,
            FontSize = 12, FontAttributes = FontAttributes.Bold, LineBreakMode = LineBreakMode.WordWrap,
            Padding = new Thickness(3),
            FlowDirection = AppButtonStyles.StackedIconFlowDirection,
            ContentLayout = new Button.ButtonContentLayout(Button.ButtonContentLayout.ImagePosition.Top, 2),
            ImageSource = icon,
        };
        button.Clicked += tapped;
        return button;
    }

    private static Button PreviewMode(string text, string id, string glyph, EventHandler tapped)
    {
        var button = new Button
        {
            Text = text, AutomationId = id, Style = AppButtonStyles.Ghost,
            FontSize = 11, FontAttributes = FontAttributes.Bold, LineBreakMode = LineBreakMode.WordWrap,
            Padding = 0, CornerRadius = 16,
            FlowDirection = AppButtonStyles.StackedIconFlowDirection,
            ContentLayout = new Button.ButtonContentLayout(Button.ButtonContentLayout.ImagePosition.Top, 2),
        };
        var icon = new FontImageSource { Glyph = glyph, FontFamily = "FluentIcons", Size = 22, FontAutoScalingEnabled = false };
        icon.SetBinding(FontImageSource.ColorProperty, new Binding(nameof(Button.TextColor), source: button));
        button.ImageSource = icon;
        button.Clicked += tapped;
        return button;
    }

    private void ApplyPreviewDockState()
    {
        if (_previewReading is null || _previewPerushim is null || _previewArticles is null) { return; }
        _previewReading.Style = IsArticlesActive ? AppButtonStyles.Ghost : AppButtonStyles.Primary;
        _previewArticles.Style = IsArticlesActive ? AppButtonStyles.Primary : AppButtonStyles.Ghost;
        _previewPerushim.Style = IsPerushimOpen && !IsArticlesActive
            ? AppButtonStyles.Selected : AppButtonStyles.Secondary;
        SemanticProperties.SetDescription(_previewReading,
            IsArticlesActive ? ReadingLabel : $"{ReadingLabel}, נבחר");
        ApplyBadgeCount(ArticlesBadgeCount);
    }

    private void OnReadingButtonClicked(object? sender, EventArgs e) =>
        ReadingRequested?.Invoke(this, EventArgs.Empty);

    private void OnPerushimChevronClicked(object? sender, EventArgs e) =>
        PerushimToggleRequested?.Invoke(this, EventArgs.Empty);

    private void OnTextButtonClicked(object? sender, EventArgs e) =>
        TextModeRequested?.Invoke(this, EventArgs.Empty);

    private void OnArticlesButtonClicked(object? sender, EventArgs e) =>
        ArticlesRequested?.Invoke(this, EventArgs.Empty);

    private void OnFullScreenClicked(object? sender, EventArgs e) =>
        FullScreenRequested?.Invoke(this, EventArgs.Empty);
}
