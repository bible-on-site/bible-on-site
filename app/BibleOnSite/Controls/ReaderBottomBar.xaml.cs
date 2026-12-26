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

    private Button? _previewReading;
    private Button? _previewPerushim;
    private Button? _previewArticles;
    private Border? _previewArticleBadge;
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
        PerushimChevronButton.IsEnabled = !isActive;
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
        var navigation = PreviewSquare("ניווט\nבתנ\"ך", "TextButton", Fonts.FluentUI.library_24_regular, OnTextButtonClicked);
        SemanticProperties.SetDescription(navigation, "ניווט בתנ\"ך ובחירת ספר ופרק");
        _previewPerushim = PreviewSquare("בחירת\nפירושים", "PerushimChevronButton",
            Fonts.FluentUI.text_bullet_list_square_24_regular, OnPerushimChevronClicked);
        SemanticProperties.SetDescription(_previewPerushim, "בחירת הפירושים שיוצגו לצד הפסוקים");

        var actions = new Grid
        {
            ColumnDefinitions = [new(DockSquare), new(DockModeWidth), new(DockSquare)],
            ColumnSpacing = 8,
            Padding = 6,
        };
        actions.Add(navigation, 0, 0);
        actions.Add(CreatePreviewModes(), 1, 0);
        actions.Add(_previewPerushim, 2, 0);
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

    private Border CreatePreviewModes()
    {
        _previewReading = PreviewMode("הפרק\nומפרשיו", "ReadingTabButton",
            Fonts.FluentUI.book_open_24_regular, OnReadingButtonClicked);
        _previewArticles = PreviewMode("מאמרי\nהפרק", "ArticlesButton",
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
            WidthRequest = DockModeWidth,
            HeightRequest = DockSquare,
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
        var icon = new FontImageSource { Glyph = glyph, FontFamily = "FluentIcons", Size = 24 };
        icon.SetAppThemeColor(FontImageSource.ColorProperty, AppButtonStyles.InkLight, AppButtonStyles.InkDark);
        var button = new Button
        {
            Text = text, AutomationId = id, Style = AppButtonStyles.Secondary,
            WidthRequest = DockSquare, HeightRequest = DockSquare, CornerRadius = 20,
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
        var icon = new FontImageSource { Glyph = glyph, FontFamily = "FluentIcons", Size = 22 };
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
        _previewPerushim.IsEnabled = !IsArticlesActive;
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
