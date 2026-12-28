using BibleOnSite.Config;
using BibleOnSite.Controls;
using BibleOnSite.Helpers;
using BibleOnSite.Services;
using System.ComponentModel;

namespace BibleOnSite.Pages;

#pragma warning disable S2333 // Reader controls and lifecycle belong to the other XAML/code-behind partials.
public partial class PerekPage
#pragma warning restore S2333
{
    private readonly ReaderChromeIdleState _homeUxControls = new();
    private IDispatcherTimer? _homeUxIdleTimer;
    private (bool Toolbar, bool Dock)? _homeUxVisibleTarget;
    private bool _homeUxActive;
    private const string HomeUxChromeAnimation = "HomeUxChrome";
#if WINDOWS
    private readonly Dictionary<VisualElement, Microsoft.UI.Xaml.UIElement> _homeUxFocusHookedChrome = [];
#endif
#if !ANDROID
    private double _homeUxTikkunOffset;
#endif

    private void ConfigureHomeUxPreview()
    {
        if (!HomeUxPreview.Enabled) { return; }
        FanMenu.IsVisible = false;
        NormalNavigationTitle.Style = AppButtonStyles.ToolbarTitle;
        NormalNavigationTitle.Padding = new Thickness(4, 0);
        NormalNavigationTitle.LineBreakMode = LineBreakMode.WordWrap;
        ReaderBookmarkButton.IsVisible = false;
        ReaderMenuOverlay.ConfigurePreviewBookmark(_viewModel);
        ReaderMenuOverlay.EnableChapterSharing();
        SemanticProperties.SetDescription(ReaderMenuButton, "כלי הקריאה");
        FinishSearchIntroduction();
        // Both bars overlay a fixed reading viewport.
        MainGrid.RowDefinitions[0].Height = SharedTopBar.BarHeight;
        MainGrid.IsClippedToBounds = true;
        ContentArea.Margin = new Thickness(0, -SharedTopBar.BarHeight, 0, 0);
        ReaderToolbar.ZIndex = 500;
#if WINDOWS
        HookHomeUxChromeFocus(ReaderToolbar);
        HookHomeUxChromeFocus(BottomBar);
        Loaded += (_, _) =>
        {
            HookHomeUxChromeFocus(ReaderToolbar);
            HookHomeUxChromeFocus(BottomBar);
        };
        Unloaded += (_, _) => UnhookHomeUxChromeFocus();
        ReaderToolbar.HandlerChanged += (_, _) => HookHomeUxChromeFocus(ReaderToolbar);
        BottomBar.HandlerChanged += (_, _) => HookHomeUxChromeFocus(BottomBar);
#endif
#if ANDROID
        ReaderToolbar.Loaded += (_, _) =>
        {
            // RecyclerView children can otherwise paint above the nested
            // navigation capsule when the content extends under the toolbar.
            if (ReaderToolbar.Handler?.PlatformView is Android.Views.View nativeBar)
            {
                nativeBar.Elevation = 8 * (nativeBar.Resources?.DisplayMetrics?.Density ?? 1);
                // Keep the toolbar above scrolling content without casting a shadow.
                nativeBar.OutlineProvider = null;
            }
        };
        PerekPickerPopup.Loaded += (_, _) =>
        {
            // Raise the full-page scrim above the native elevation of the toolbar.
            if (PerekPickerPopup.Handler?.PlatformView is Android.Views.View nativePicker)
            {
                nativePicker.Elevation = 9 * (nativePicker.Resources?.DisplayMetrics?.Density ?? 1);
                nativePicker.OutlineProvider = null;
            }
        };
#endif
        ReadingProgressLayer.TranslationY = -SharedTopBar.BarHeight;
        ArticlesCollection.Margin = new Thickness(0, SharedTopBar.BarHeight, 0, 0);
        PerekCarousel.PropertyChanged += (_, e) =>
        {
            if (e.PropertyName == nameof(PerekCarousel.IsVisible) && !PerekCarousel.IsVisible)
            {
                // Articles replace the scrolling surface, so they must not
                // inherit a toolbar hidden by the preceding text scroll.
                RevealHomeUxControls();
            }
        };
        PerekCarousel.SizeChanged += (_, _) => RefreshIdleHomeUxControls();
        ReaderMenuOverlay.PropertyChanged += RevealWhenOverlayOpens;
        PerekPickerPopup.PropertyChanged += RevealWhenOverlayOpens;
        ChapterSearch.PropertyChanged += RevealWhenOverlayOpens;
        PerushimPanel.IsOpenChanged += (_, isOpen) =>
        {
            if (isOpen) { RevealHomeUxControls(); }
        };
        FanMenu.Satellites.Remove(PrevPerekButton);
        FanMenu.Satellites.Remove(NextPerekButton);
        _viewModel.PropertyChanged += (_, e) =>
        {
            if (e.PropertyName is not (nameof(_viewModel.Perek) or nameof(_viewModel.IsTikkunKorimEnabled)
                or nameof(_viewModel.SelectedPasukNums))) { return; }
#if !ANDROID
            _homeUxTikkunOffset = 0;
#endif
            if (e.PropertyName is nameof(_viewModel.Perek) or nameof(_viewModel.IsTikkunKorimEnabled))
            {
                ResetHomeUxControls();
            }
            else
            {
                RevealHomeUxControls();
            }
        };
        ReaderMenuOverlay.ScrollToStartRequested += (_, _) =>
        {
#if MACCATALYST
            ClearMacSearchVerseAnchor();
#endif
            ResetHomeUxControls();
            _chrome.JumpToReadingStart();
        };
#if MACCATALYST
        PerekCarousel.SizeChanged += async (_, _) => await OnMacSearchCarouselSizeChangedAsync();
#endif
        ReaderMenuOverlay.PreferencesRequested += async (_, _) =>
            await ShellAppNavigator.Instance.GoToAsync(AppRoutes.Preferences);
        ReaderMenuOverlay.ShareChapterRequested += async (_, _) => await ShareChapterAsync();
        Appearing += (_, _) =>
        {
            _homeUxActive = true;
            ResetHomeUxControls(animate: false);
        };
        Disappearing += (_, _) =>
        {
            _homeUxActive = false;
            _homeUxIdleTimer?.Stop();
            this.AbortAnimation(HomeUxChromeAnimation);
        };

        void RevealWhenOverlayOpens(object? sender, PropertyChangedEventArgs e)
        {
            if (e.PropertyName == nameof(IsVisible) && sender is VisualElement { IsVisible: true })
            {
                RevealHomeUxControls();
            }
        }
    }

#if WINDOWS
    private void HookHomeUxChromeFocus(VisualElement chrome)
    {
        if (_homeUxFocusHookedChrome.TryGetValue(chrome, out var previous))
        {
            if (ReferenceEquals(previous, chrome.Handler?.PlatformView))
            {
                return;
            }

            previous.GotFocus -= OnHomeUxChromeGotFocus;
            _homeUxFocusHookedChrome.Remove(chrome);
        }

        if (chrome.Handler?.PlatformView is Microsoft.UI.Xaml.UIElement native)
        {
            native.GotFocus += OnHomeUxChromeGotFocus;
            _homeUxFocusHookedChrome[chrome] = native;
        }
    }

    private void UnhookHomeUxChromeFocus()
    {
        foreach (var native in _homeUxFocusHookedChrome.Values)
        {
            native.GotFocus -= OnHomeUxChromeGotFocus;
        }
        _homeUxFocusHookedChrome.Clear();
    }

    /// <summary>
    /// Keyboard focus is chrome activity just like a scroll or drag. Revealing
    /// here also recovers if focus reaches a control in the instant the idle
    /// fade is removing its hit target.
    /// </summary>
    private void OnHomeUxChromeGotFocus(object sender, Microsoft.UI.Xaml.RoutedEventArgs e) =>
        RevealHomeUxControls();
#endif

    private void ConfigureHomeUxReadingSurface(CollectionView? list)
    {
        if (!HomeUxPreview.Enabled || list?.Parent is not Grid page) { return; }
        var heading = page.Children.OfType<Grid>().FirstOrDefault(child => Grid.GetRow(child) == 0);
        if (heading is null) { return; }
        var headerContent = list.Header as VerticalStackLayout;
        page.Remove(heading);
        heading.Margin = new Thickness(0, SharedTopBar.BarHeight, 0, 0);
        heading.SetBinding(BindingContextProperty, new Binding(nameof(BindingContext), source: list));
        if (headerContent is not null)
        {
            headerContent.Children.Insert(0, heading);
        }
        else
        {
            list.Header = heading;
        }
        Grid.SetRow(list, 0);
        Grid.SetRowSpan(list, 2);
        // The alternate continuous-text surface needs the same initial inset.
        foreach (var flow in page.Children.OfType<ScrollView>())
        {
            if (flow.Content is { } content)
            {
                content.Margin = new Thickness(0, SharedTopBar.BarHeight, 0, 0);
            }
        }
    }

    private void ApplyHomeUxControls((bool Toolbar, bool Dock) visible, bool animate = true)
    {
        if (animate && _homeUxVisibleTarget == visible) { return; }
        _homeUxVisibleTarget = visible;
        this.AbortAnimation(HomeUxChromeAnimation);
        ReaderToolbar.InputTransparent = !visible.Toolbar;
        BottomBar.InputTransparent = !visible.Dock;
        AutomationProperties.SetExcludedWithChildren(ReaderToolbar, !visible.Toolbar);
        AutomationProperties.SetExcludedWithChildren(BottomBar, !visible.Dock);
        var targetY = visible.Toolbar ? 0 : -SharedTopBar.BarHeight;
        var targetOpacity = visible.Dock ? 1d : 0d;
        if (!animate)
        {
            ReaderToolbar.TranslationY = targetY;
            BottomBar.Opacity = targetOpacity;
            Dispatcher.Dispatch(RefreshCurrentReadingProgressMeasurement);
            return;
        }
        var startY = ReaderToolbar.TranslationY;
        var startOpacity = BottomBar.Opacity;
        var duration = targetY > startY || targetOpacity > startOpacity ? 160u : 240u;
        // The fading dock does not relayout the scroller. Measure when the
        // opacity transition lands; sampling the transient start state can
        // otherwise paint a false completion while chrome is fading back in.
        new Animation(progress =>
        {
            ReaderToolbar.TranslationY = startY + (targetY - startY) * progress;
            BottomBar.Opacity = startOpacity + (targetOpacity - startOpacity) * progress;
        }).Commit(this, HomeUxChromeAnimation, 16, duration, Easing.CubicOut,
            (_, _) => Dispatcher.Dispatch(RefreshCurrentReadingProgressMeasurement));
    }

    private void UpdateHomeUxScroll(VisualElement readingSurface, double delta)
    {
        if (!HomeUxPreview.Enabled || !_homeUxActive || ExitFullScreenButton.IsVisible
            || !readingSurface.IsVisible || !ReferenceEquals(readingSurface.BindingContext, _viewModel.Perek))
        {
            return;
        }
#if ANDROID
        // The raw touch tracker arms hiding on Android.
        _ = delta;
#else
        var userScroll = double.IsFinite(delta) && Math.Abs(delta) >= 0.5;
#if IOS
        // Search landings and jumps also emit Scrolled.
        userScroll = userScroll && GetAppleReadingScrollView(readingSurface) is { } native
            && (native.Dragging || native.Decelerating);
#endif
        if (userScroll)
        {
            _homeUxControls.NoteScroll(Environment.TickCount64);
            ApplyHomeUxControls((true, true));
            StartHomeUxIdleTimer();
            return;
        }
#endif
        RefreshIdleHomeUxControls(readingSurface);
    }

    private void RefreshIdleHomeUxControls(VisualElement? readingSurface = null)
    {
        if (!_homeUxActive || _homeUxControls.IsVisible || ExitFullScreenButton.IsVisible) { return; }
        if (KeepHomeUxControlsVisible)
        {
            RevealHomeUxControls();
            return;
        }

        readingSurface ??= PerekCarousel.GetVisualTreeDescendants().OfType<VisualElement>()
            .FirstOrDefault(view => view is CollectionView or ScrollView && view.IsVisible
                && ReferenceEquals(view.BindingContext, _viewModel.Perek) && view.Handler is not null && view.Height > 0);
        ApplyHomeUxControls(_homeUxControls.GetVisibility(GetHomeUxScrollEdges(readingSurface)));
    }

    // The scrolling header and footer reserve the overlay height. At each
    // native scroll limit the corresponding bar overlaps that space instead
    // of text. A realized surface can be at both limits at once.
    private static ReaderScrollEdges? GetHomeUxScrollEdges(VisualElement? readingSurface)
    {
#if ANDROID
        return readingSurface?.Handler?.PlatformView is Android.Views.View { Height: > 0 } native
            ? new(!native.CanScrollVertically(-1), !native.CanScrollVertically(1)) : null;
#elif IOS || MACCATALYST
        if (GetAppleReadingScrollView(readingSurface) is not { } native || native.Bounds.Height <= 0) { return null; }
        var insets = native.AdjustedContentInset;
        return ReaderScrollEdges.FromOffsets(native.ContentOffset.Y, -insets.Top,
            native.ContentSize.Height - native.Bounds.Height + insets.Bottom);
#elif WINDOWS
        var native = readingSurface?.Handler?.PlatformView switch
        {
            Microsoft.UI.Xaml.Controls.ScrollViewer scroll => scroll,
            Microsoft.UI.Xaml.DependencyObject platformView =>
                ReaderCarousel.FindNativeDescendant<Microsoft.UI.Xaml.Controls.ScrollViewer>(platformView),
            _ => null,
        };
        return native is { ViewportHeight: > 0 }
            ? ReaderScrollEdges.FromOffsets(native.VerticalOffset, 0, native.ScrollableHeight) : null;
#else
        _ = readingSurface; // Native geometry is unavailable on this target.
        return null;
#endif
    }

#if IOS || MACCATALYST
    private static UIKit.UIScrollView? GetAppleReadingScrollView(VisualElement? readingSurface) =>
        readingSurface is CollectionView list ? SearchMatchLanding.GetNativeReaderCollection(list) :
            readingSurface?.Handler?.PlatformView as UIKit.UIScrollView;
#endif

    private bool KeepHomeUxControlsVisible => ReaderSurfaceState.IsActive(_viewModel.SelectedPasukNums.Count,
            _chapterRecitationSelection, _focusedPasuk != null, _recitationCursor.PlayingKey != null)
            || ReaderChromeFocus.HasKeyboardFocus(ReaderToolbar) || ReaderChromeFocus.HasKeyboardFocus(BottomBar)
            || _chrome.IsShowingArticles || ChapterSearch.IsSearchOpen || ReaderMenuOverlay.IsVisible
            || PerushimPanel.IsOpen || PerekPickerPopup.IsVisible;

    private void OnHomeUxReadingDragChanged(bool dragging)
    {
        if (!HomeUxPreview.Enabled || ExitFullScreenButton.IsVisible) { return; }
        if (dragging) { _homeUxControls.DragStarted(Environment.TickCount64); }
        else { _homeUxControls.DragEnded(Environment.TickCount64); }
        ApplyHomeUxControls((true, true));
        StartHomeUxIdleTimer();
    }

    private void StartHomeUxIdleTimer()
    {
        if (!_homeUxActive || !_homeUxControls.HasInteracted) { return; }
        if (_homeUxIdleTimer is null)
        {
            _homeUxIdleTimer = Dispatcher.CreateTimer();
            _homeUxIdleTimer.Interval = TimeSpan.FromMilliseconds(100);
            _homeUxIdleTimer.Tick += (_, _) =>
            {
                if (_homeUxControls.Tick(Environment.TickCount64, KeepHomeUxControlsVisible)) { return; }
                _homeUxIdleTimer.Stop();
                RefreshIdleHomeUxControls();
            };
        }
        _homeUxIdleTimer.Start();
    }

    private void RevealHomeUxControls()
    {
        if (!HomeUxPreview.Enabled || ExitFullScreenButton.IsVisible) { return; }
        _homeUxControls.Reveal(Environment.TickCount64);
        ApplyHomeUxControls((true, true));
        StartHomeUxIdleTimer();
    }

    private void ResetHomeUxControls(bool animate = true)
    {
        _homeUxControls.Reset();
        _homeUxIdleTimer?.Stop();
        ApplyHomeUxControls((true, true), animate);
    }
}
