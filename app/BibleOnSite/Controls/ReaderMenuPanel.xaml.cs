namespace BibleOnSite.Controls;

using BibleOnSite.Helpers;
using BibleOnSite.ViewModels;
using Fonts;

/// <summary>
/// The reader's ⋮ options dropdown shared by the perek and parasha readers:
/// the contextual עשרת הדברות picker plus שניים מקרא, תיקון קוראים and
/// הסתר שם השם toggles. Tapping a toggle row raises its event and closes the
/// panel; tapping the dimmed page around it just
/// dismisses it. In articles mode (<see cref="IsArticlesMode"/>) the
/// scripture reading modes do not apply to an article catalogue (#3401).
/// </summary>
#pragma warning disable S2333 // MAUI XAML generates the other partial declaration.
public partial class ReaderMenuPanel : Grid, IReaderMenuSurface
#pragma warning restore S2333
{
#pragma warning disable S3264 // Subscribed by the reader pages' code-behind; Codacy's per-file analysis misses them.
    /// <summary>שניים מקרא row tapped — the page flips the view-model flag.</summary>
    public event EventHandler? ShnayimMikraToggled;

    /// <summary>תיקון קוראים row tapped — the page flips the view-model flag.</summary>
    public event EventHandler? TikkunKorimToggled;

    /// <summary>הסתר שם השם row tapped — the page flips the view-model flag.</summary>
    public event EventHandler? DivineNameMaskingToggled;
    public event EventHandler? ScrollToStartRequested;
    public event EventHandler? PreferencesRequested;
#pragma warning restore S3264

    public static readonly BindableProperty IsArticlesModeProperty =
        BindableProperty.Create(nameof(IsArticlesMode), typeof(bool), typeof(ReaderMenuPanel), false,
            propertyChanged: (bindable, _, _) => ((ReaderMenuPanel)bindable).OnPropertyChanged(nameof(IsTaamimPickerVisible)));

    public static readonly BindableProperty IsTaamimApplicableProperty =
        BindableProperty.Create(nameof(IsTaamimApplicable), typeof(bool), typeof(ReaderMenuPanel), false,
            propertyChanged: (bindable, _, _) => ((ReaderMenuPanel)bindable).OnPropertyChanged(nameof(IsTaamimPickerVisible)));

    /// <summary>Whether the active scripture range overlaps עשרת הדברות.</summary>
    public bool IsTaamimApplicable
    {
        get => (bool)GetValue(IsTaamimApplicableProperty);
        set => SetValue(IsTaamimApplicableProperty, value);
    }

    /// <summary>Whether the picker row should be visible for the active content.</summary>
    public bool IsTaamimPickerVisible => IsTaamimApplicable && !IsArticlesMode;

    /// <summary>
    /// Whether the active content is the articles view. The shared reader
    /// chrome drives this with its articles/text swap; the XAML rows bind
    /// their visibility to it so a hidden action leaves no layout space,
    /// hit target, focus stop or accessibility node (#3401).
    /// </summary>
    public bool IsArticlesMode
    {
        get => (bool)GetValue(IsArticlesModeProperty);
        set => SetValue(IsArticlesModeProperty, value);
    }

    private readonly Grid _previewActions = new() { ColumnSpacing = 6 };

    public ReaderMenuPanel()
    {
        InitializeComponent();
        if (Config.HomeUxPreview.Enabled) { ConfigurePreviewTools(); }
    }

    private void ConfigurePreviewTools()
    {
        BackgroundColor = Color.FromArgb("#40000000");
        ToolsCard.HorizontalOptions = LayoutOptions.Fill;
        ToolsCard.VerticalOptions = LayoutOptions.Start;
        ToolsCard.Margin = 0;
        ToolsCard.Padding = 8;
        ToolsCard.StrokeShape = new Microsoft.Maui.Controls.Shapes.RoundRectangle { CornerRadius = 0 };
        ToolRows.Spacing = 4;

        _previewActions.ColumnDefinitions.Add(new ColumnDefinition(GridLength.Star));
        _previewActions.ColumnDefinitions.Add(new ColumnDefinition(GridLength.Star));
        _previewActions.Add(ToolAction("העדפות", FluentUI.settings_20_regular, "ReaderPreferences",
            (_, _) => PreferencesRequested?.Invoke(this, EventArgs.Empty)), 0, 0);
        _previewActions.Add(ToolAction("להתחלה", FluentUI.arrow_upload_20_regular, "ReaderScrollToStart",
            (_, _) => ScrollToStartRequested?.Invoke(this, EventArgs.Empty), "לתחילת הקריאה"), 1, 0);
        ToolRows.Insert(0, _previewActions);

        foreach (var row in ToolRows.Children.OfType<TappableView>())
        {
            row.MinimumHeightRequest = 48;
        }

        ToolsCard.Content = null;
        ToolsCard.Content = new ScrollView { Content = ToolRows, VerticalOptions = LayoutOptions.Start };
        SizeChanged += (_, _) => ToolsCard.MaximumHeightRequest = Math.Max(0, Height - ReaderSafeArea.BottomBarHeight);
    }

    internal void ConfigurePreviewBookmark(PerekViewModel viewModel)
    {
        var bookmark = ToolAction("סימנייה", FluentUI.bookmark_20_regular, "ReaderToolsBookmark",
            (_, _) => viewModel.ToggleBookmarkCommand.Execute(null));
        bookmark.SetBinding(SemanticProperties.DescriptionProperty,
            new Binding(nameof(PerekViewModel.BookmarkActionDescription), source: viewModel));
        bookmark.SetBinding(ToolTipProperties.TextProperty,
            new Binding(nameof(PerekViewModel.BookmarkActionDescription), source: viewModel));
        bookmark.Triggers.Add(new DataTrigger(typeof(Button))
        {
            Binding = new Binding(nameof(PerekViewModel.IsBookmarked), source: viewModel),
            Value = true,
            Setters =
            {
                new Setter { Property = Button.BorderWidthProperty, Value = 2d },
                new Setter { Property = Button.FontAttributesProperty, Value = FontAttributes.Bold },
            },
        });

        _previewActions.ColumnDefinitions.Add(new ColumnDefinition(GridLength.Star));
        foreach (var action in _previewActions.Children.OfType<Button>())
        {
            Grid.SetColumn(action, Grid.GetColumn(action) + 1);
        }

        _previewActions.Insert(0, bookmark);
    }

    private Button ToolAction(string title, string glyph, string id, EventHandler selected, string? description = null)
    {
        var icon = new FontImageSource { Glyph = glyph, FontFamily = "FluentIcons", Size = 20 };
        icon.SetAppThemeColor(FontImageSource.ColorProperty, AppButtonStyles.InkLight, AppButtonStyles.InkDark);
        var action = new Button
        {
            Text = title,
            ImageSource = icon,
            ContentLayout = new Button.ButtonContentLayout(Button.ButtonContentLayout.ImagePosition.Top, 2),
            AutomationId = id,
            Style = AppButtonStyles.Secondary,
            HeightRequest = 52,
            FontSize = 14,
            CornerRadius = 6,
            Padding = new Thickness(4, 6),
        };
        if (description is not null)
        {
            SemanticProperties.SetDescription(action, description);
            ToolTipProperties.SetText(action, description);
        }

        action.Clicked += (_, args) => { Close(); selected(this, args); };
        return action;
    }

    /// <summary>Whether the dropdown is currently shown.</summary>
    public bool IsOpen => IsVisible;

    /// <summary>Toggles the dropdown's visibility.</summary>
    public void Toggle() => IsVisible = !IsVisible;

    /// <summary>Dismisses the dropdown.</summary>
    public void Close() => IsVisible = false;

    private void OnDismissed(object? sender, TappedEventArgs e) => Close();

    // Internal so unit tests drive the same activation the XAML's
    // Activated="…" wiring raises (the TappableView.SendActivated contract).
    internal void OnShnayimMikraTapped(object? sender, TappedEventArgs e)
    {
        Close();
        // A stale callback must not flip a scripture mode while articles are
        // shown — the hidden row has no live hit target of its own (#3401).
        if (IsArticlesMode)
        {
            return;
        }

        ShnayimMikraToggled?.Invoke(this, EventArgs.Empty);
    }

    internal void OnTikkunKorimTapped(object? sender, TappedEventArgs e)
    {
        Close();
        if (IsArticlesMode)
        {
            return;
        }

        TikkunKorimToggled?.Invoke(this, EventArgs.Empty);
    }

    internal void OnDivineNameMaskingTapped(object? sender, TappedEventArgs e)
    {
        Close();
        DivineNameMaskingToggled?.Invoke(this, EventArgs.Empty);
    }
}
