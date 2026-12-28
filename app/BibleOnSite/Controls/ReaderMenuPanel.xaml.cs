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
    public event EventHandler? ShareChapterRequested;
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

    private const double DrawerMaxHeight = 400;
    private const double ActionSize = 64;
    private const string ShareChapterId = "ReaderShareChapter";

    private readonly HorizontalStackLayout _previewActions = new()
    {
        Spacing = 6,
        HorizontalOptions = LayoutOptions.Center,
    };
    private int _sheetVersion;
    private bool _dismissInProgress;

    public ReaderMenuPanel()
    {
        InitializeComponent();
        if (Config.HomeUxPreview.Enabled) { ConfigurePreviewTools(); }
    }

    private void ConfigurePreviewTools()
    {
        BackgroundColor = Color.FromArgb("#40000000");
        IsClippedToBounds = true;
        ToolsCard.AutomationId = "ReaderToolsSheet";
        ToolsCard.HorizontalOptions = OperatingSystem.IsWindows() ? LayoutOptions.Center : LayoutOptions.Fill;
        ToolsCard.MaximumWidthRequest = OperatingSystem.IsWindows()
            ? DesktopLayout.ReaderSheetMaxWidth : double.PositiveInfinity;
        ToolsCard.VerticalOptions = LayoutOptions.End;
        ToolsCard.Margin = 0;
        ToolsCard.Padding = new Thickness(8, 0, 8, 8);
        ToolsCard.StrokeShape = new Microsoft.Maui.Controls.Shapes.RoundRectangle
        {
            CornerRadius = new CornerRadius(16, 16, 0, 0),
        };
        ToolRows.Spacing = 4;

        _previewActions.Add(ToolAction("העדפות", FluentUI.settings_20_regular, "ReaderPreferences",
            (_, _) => PreferencesRequested?.Invoke(this, EventArgs.Empty)));
        _previewActions.Add(ToolAction("להתחלה", FluentUI.arrow_upload_20_regular, "ReaderScrollToStart",
            (_, _) => ScrollToStartRequested?.Invoke(this, EventArgs.Empty), "לתחילת הקריאה"));
        ToolRows.Insert(0, _previewActions);

        foreach (var row in ToolRows.Children.OfType<TappableView>())
        {
            row.MinimumHeightRequest = 48;
        }

        var handleBar = new BoxView
        {
            WidthRequest = 40,
            HeightRequest = 4,
            CornerRadius = 2,
            HorizontalOptions = LayoutOptions.Center,
            VerticalOptions = LayoutOptions.Center,
            InputTransparent = true,
        };
        handleBar.SetAppThemeColor(BackgroundColorProperty, Color.FromArgb("#ACACAC"), Color.FromArgb("#6E6E6E"));
        var handle = new Grid
        {
            AutomationId = "ReaderToolsDragHandle",
            HeightRequest = 24,
            Children = { handleBar },
        };
        var pan = new PanGestureRecognizer();
        pan.PanUpdated += OnHandlePanUpdated;
        handle.GestureRecognizers.Add(pan);
        ToolsCard.Content = null;
        // Android fills an allotted viewport when ScrollView uses Fill. Measure
        // the rows intrinsically, with a maximum viewport for short readers.
        var scroll = new ScrollView { Content = ToolRows, VerticalOptions = LayoutOptions.Start };
        var content = new Grid { RowDefinitions = [new(GridLength.Auto), new(GridLength.Auto)] };
        content.Add(handle, 0, 0);
        content.Add(scroll, 0, 1);
        ToolsCard.Content = content;

        void ApplyDrawerLimit(double maxHeight)
        {
            ToolsCard.MaximumHeightRequest = maxHeight;
            scroll.MaximumHeightRequest = Math.Max(0, maxHeight - handle.HeightRequest
                - ToolsCard.Padding.VerticalThickness - 2 * ToolsCard.StrokeThickness);
        }

        ApplyDrawerLimit(DrawerMaxHeight);
        SizeChanged += (_, _) => ApplyDrawerLimit(Math.Clamp(Height - 24, 0, DrawerMaxHeight));
    }

    internal void ConfigurePreviewBookmark(PerekViewModel viewModel)
    {
        var bookmark = ToolAction("סימניה", FluentUI.bookmark_20_regular, "ReaderToolsBookmark",
            (_, _) => viewModel.ToggleBookmarkCommand.Execute(null));
        bookmark.LineBreakMode = LineBreakMode.WordWrap;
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
                new Setter { Property = Button.TextProperty, Value = "הסר סימניה" },
                new Setter { Property = Button.ImageSourceProperty, Value = ImageSource.FromFile("bookmark_filled.png") },
                new Setter { Property = Button.BorderWidthProperty, Value = 2d },
                new Setter { Property = Button.FontAttributesProperty, Value = FontAttributes.Bold },
            },
        });

        _previewActions.Insert(0, bookmark);
    }

    internal void EnableChapterSharing()
    {
        if (!Config.HomeUxPreview.Enabled || _previewActions.Children.OfType<Button>()
            .Any(button => button.AutomationId == ShareChapterId))
        {
            return;
        }

        _previewActions.Add(ToolAction("שיתוף", FluentUI.share_20_regular, ShareChapterId,
            (_, _) => ShareChapterRequested?.Invoke(this, EventArgs.Empty), "שיתוף הפרק"));
    }

    private Button ToolAction(string title, string glyph, string id, EventHandler selected, string? description = null)
    {
        var icon = new FontImageSource { Glyph = glyph, FontFamily = "FluentIcons", Size = 20, FontAutoScalingEnabled = false };
        icon.SetAppThemeColor(FontImageSource.ColorProperty, AppButtonStyles.InkLight, AppButtonStyles.InkDark);
        var action = new Button
        {
            Text = title,
            ImageSource = icon,
            FlowDirection = AppButtonStyles.StackedIconFlowDirection,
            ContentLayout = new Button.ButtonContentLayout(Button.ButtonContentLayout.ImagePosition.Top, 2),
            AutomationId = id,
            Style = AppButtonStyles.Secondary,
            WidthRequest = ActionSize,
            HeightRequest = ActionSize,
            FontSize = 13,
            CornerRadius = 6,
            Padding = new Thickness(2, 6),
        };
        if (description is not null)
        {
            SemanticProperties.SetDescription(action, description);
            ToolTipProperties.SetText(action, description);
        }

        action.Clicked += (_, args) => { Close(); selected(this, args); };
        return action;
    }

    /// <summary>Whether the reader tools are currently shown.</summary>
    public bool IsOpen => IsVisible;

    private bool CanAnimateDrawer => Config.HomeUxPreview.Enabled && Handler is not null
        && MotionPreferences.PlatformPrefersMotion();

    /// <summary>Toggles the reader tools.</summary>
    public void Toggle()
    {
        if (IsOpen)
        {
            _ = DismissDrawerAsync();
            return;
        }

        var animate = CanAnimateDrawer;
        if (animate)
        {
            ToolsCard.TranslationY = ToolsCard.Height > 0 ? ToolsCard.Height : ToolsCard.MaximumHeightRequest;
        }

        IsVisible = true;
        if (animate)
        {
            _ = ToolsCard.TranslateToAsync(0, 0, 220, Easing.CubicOut);
        }
    }

    /// <summary>Closes the tools immediately before starting a reader action or navigating away.</summary>
    public void Close()
    {
        ++_sheetVersion;
        if (Handler is not null)
        {
            ToolsCard.CancelAnimations();
        }
        ToolsCard.TranslationY = 0;
        ToolsCard.InputTransparent = false;
        _dismissInProgress = false;
        IsVisible = false;
    }

    private async Task DismissDrawerAsync()
    {
        if (_dismissInProgress)
        {
            return;
        }

        if (!CanAnimateDrawer || ToolsCard.Height <= 0)
        {
            Close();
            return;
        }

        _dismissInProgress = true;
        ToolsCard.InputTransparent = true;
        var version = ++_sheetVersion;
        await ToolsCard.TranslateToAsync(0, ToolsCard.Height, 180, Easing.CubicIn);
        if (version == _sheetVersion)
        {
            Close();
        }
    }

    private void OnDismissed(object? sender, TappedEventArgs e) => _ = DismissDrawerAsync();

    internal void OnHandlePanUpdated(object? sender, PanUpdatedEventArgs e)
    {
        if (!IsOpen || _dismissInProgress)
        {
            return;
        }

        switch (e.StatusType)
        {
            case GestureStatus.Started:
                if (Handler is not null)
                {
                    ToolsCard.CancelAnimations();
                }
                break;
            case GestureStatus.Running:
                ToolsCard.TranslationY = Math.Clamp(e.TotalY, 0, Math.Max(0, ToolsCard.Height));
                break;
            case GestureStatus.Completed when ToolsCard.TranslationY > Math.Min(70, ToolsCard.Height * 0.3):
                _ = DismissDrawerAsync();
                break;
            case GestureStatus.Completed:
            case GestureStatus.Canceled:
                if (CanAnimateDrawer)
                {
                    _ = ToolsCard.TranslateToAsync(0, 0, 150, Easing.CubicOut);
                }
                else
                {
                    ToolsCard.TranslationY = 0;
                }
                break;
            default:
                // A framework gesture status outside this set does not move the drawer.
                break;
        }
    }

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
