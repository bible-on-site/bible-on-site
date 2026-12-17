namespace BibleOnSite;

public partial class App : Application
{
#if WINDOWS
    private const string DesktopTitle = "תנ\"ך על הפרק";
#endif

    public App()
    {
        try
        {
            InitializeComponent();
            UpdateReadingLetterSpacing();
            Services.PreferencesService.Instance.PreferencesChanged += OnPreferencesChanged;
        }
        #pragma warning disable S2221 // Deliberate failure boundary: init failure is logged then rethrown
        catch (Exception ex) //NOSONAR — init failure is logged then rethrown.
        {
            #pragma warning restore S2221
            System.Diagnostics.Debug.WriteLine($"InitializeComponent failed: {ex}");
            Console.Error.WriteLine($"InitializeComponent failed: {ex}");
            throw;
        }
    }

    private void OnPreferencesChanged(object? sender, EventArgs args) =>
        MainThread.BeginInvokeOnMainThread(UpdateReadingLetterSpacing);

    private void UpdateReadingLetterSpacing()
    {
        const string key = nameof(Services.PreferencesService.ReadingLetterSpacing);
        var spacing = Services.PreferencesService.Instance.ReadingLetterSpacing;
        // Other preferences (including bookmarks) share this notification.
        // Avoid invalidating every visible reader on unrelated changes.
        if (!Resources.TryGetValue(key, out var current) || !spacing.Equals(current))
        {
            Resources[key] = spacing;
        }
    }

    protected override Window CreateWindow(IActivationState? activationState)
    {
        try
        {
            var shell = new AppShell();
            var window = new Window(shell);
            window.Stopped += (_, _) => Services.RecitationService.Instance.RequestPlaybackStop();
#if WINDOWS
            window.Title = DesktopTitle;
            // Window minimums + persisted bounds + shared keyboard/mouse
            // shortcuts are attached before the title bar so the window
            // opens at its desktop size (#2766).
            var chrome = DesktopWindowChrome.Attach(window, shell);
            window.TitleBar = CreateTitleBar(shell, chrome);
#endif
            Services.SearchIndexService.WarmupForE2e();
            return window;
        }
        #pragma warning disable S2221 // Deliberate failure boundary: window-creation failure is logged then rethrown
        catch (Exception ex) //NOSONAR — window-creation failure is logged then rethrown.
        {
            #pragma warning restore S2221
            System.Diagnostics.Debug.WriteLine($"CreateWindow failed: {ex}");
            Console.Error.WriteLine($"CreateWindow failed: {ex}");
            throw;
        }
    }

#if WINDOWS
    /// <summary>
    /// Windows Back lives in the title-bar chrome rather than the content
    /// toolbar (#2467). A LeadingContent view handles its own input, so the
    /// button is clickable without disturbing the drag region or the window
    /// system controls. The press rides the shared RunBack ordering — open
    /// flyout first, then the page's transient surfaces, then navigation —
    /// so a flyout-visible Back press cannot navigate behind the drawer
    /// (#2766). The button is disabled at a root destination — it never
    /// acts as an app-exit control.
    /// </summary>
    private static TitleBar CreateTitleBar(AppShell shell, DesktopWindowChrome chrome)
    {
        var back = CreateTitleBarButton(
            Fonts.FluentUI.arrow_right_16_regular, 14, "TitleBarBackButton", "חזור", "חזור (Alt+Left)");
        back.IsEnabled = false;

        // In the RTL title bar the first child is the far-right control: the
        // hamburger owns the edge and Back sits beside it toward the title,
        // matching the touch capsule's stable order without duplicating it in
        // the reader toolbar (#3923).
        var navigationRow = new HorizontalStackLayout
        {
            Spacing = 0,
            FlowDirection = FlowDirection.RightToLeft,
            VerticalOptions = LayoutOptions.Center,
        };
        if (!Config.HomeUxPreview.Enabled)
        {
            var navigation = CreateTitleBarButton(
                Fonts.FluentUI.navigation_24_regular, 18, "TitleBarNavigationButton", "תפריט ניווט", "תפריט ניווט");
            navigation.Clicked += (_, _) => Controls.SharedTopBar.RequestNavPane(shell);
            navigationRow.Add(navigation);
            chrome.SetTitleBarNavigationButton(navigation);
        }
        navigationRow.Add(back);

        void RefreshBackEnabled() =>
            back.IsEnabled = Helpers.DesktopInputPlan.IsBackActionAvailable(
                shell.IsFlyoutOverlayOpen, shell.Navigation.NavigationStack.Count > 1);

        back.Clicked += (_, _) =>
        {
            chrome.RunBack();
            back.Dispatcher.Dispatch(RefreshBackEnabled);
        };
        shell.Navigated += (_, _) => RefreshBackEnabled();
        shell.PropertyChanged += (_, args) =>
        {
            if (args.PropertyName == nameof(Shell.FlyoutIsPresented))
            {
                RefreshBackEnabled();
            }
        };
        RefreshBackEnabled();
        return new TitleBar
        {
            Title = DesktopTitle,
            FlowDirection = FlowDirection.RightToLeft,
            LeadingContent = navigationRow,
        };
    }

    private static Button CreateTitleBarButton(string glyph, double fontSize, string automationId,
        string accessibilityLabel, string tooltip)
    {
        var button = new Button
        {
            Text = glyph,
            FontFamily = "FluentIcons",
            FontSize = fontSize,
            WidthRequest = 42,
            HeightRequest = 32,
            Padding = 0,
            // Title-bar chrome keeps its authored compact size: the shared
            // Secondary outline and 48dp floor would stretch and ring it (#3454).
            BackgroundColor = Colors.Transparent,
            BorderWidth = 0,
            MinimumHeightRequest = 0,
            MinimumWidthRequest = 0,
            AutomationId = automationId,
        };
        button.SetAppThemeColor(Button.TextColorProperty, Colors.Black, Colors.White);
        SemanticProperties.SetDescription(button, accessibilityLabel);
        ToolTipProperties.SetText(button, tooltip);
        VisualStateManager.SetVisualStateGroups(button,
        [
            new VisualStateGroup
            {
                Name = "CommonStates",
                States =
                {
                    new VisualState { Name = "Normal" },
                    new VisualState
                    {
                        Name = "Disabled",
                        Setters =
                        {
                            new Setter { Property = VisualElement.BackgroundColorProperty, Value = Colors.Transparent },
                            new Setter { Property = VisualElement.OpacityProperty, Value = 0.4 },
                        },
                    },
                },
            },
        ]);
        return button;
    }
#endif
}
