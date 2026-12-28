using BibleOnSite.Helpers;
using BibleOnSite.Models;
using BibleOnSite.Services;
using BibleOnSite.ViewModels;

namespace BibleOnSite.Controls;

/// <summary>
/// The reader's perushim bottom sheet shared by the perek, parasha and masora
/// readers: the slide-up commentary panel, its pan-to-dismiss/expand gesture,
/// the RTL search that narrows the visible rows to matching names, and the
/// checkbox toggle pipeline. The host view model implements
/// <see cref="IPerushimSheetViewModel"/> for checked-state; everything else
/// binds through the ambient BindingContext (FilteredPerushim,
/// CheckedPerushim, PerushimSelectionStatus…).
/// </summary>
#pragma warning disable S2333 // MAUI XAML generates the other partial declaration.
public partial class PerushimSheet : Border, IReaderPerushimSheetSurface
#pragma warning restore S2333
{
    private const string SheetHeightAnimation = "PerushimSheetHeight";
    private bool _isExpanded;
    private bool _panInProgress;
    private double _panelHeight;
    private double _expandedHeight;
    private double _hostWidth;
    private double _dockedWidth;
    private double _panStartHeight;
    private double _lastPanY;
    private readonly PanVelocityTracker _panVelocity = new();
    private readonly PanGestureRecognizer _panelPanRecognizer;
#if WINDOWS
    private readonly PerushimPaneContrast _paneContrast;
#endif

    private bool _isTogglingPerush;

    /// <summary>Whether the sheet is currently open.</summary>
    public bool IsOpen { get; private set; }

    /// <inheritdoc/>
    public bool ContainsKeyboardFocus => ReaderChromeFocus.HasKeyboardFocus(this);

    /// <summary>Raised whenever <see cref="IsOpen"/> changes (toggle, pan-dismiss).</summary>
#pragma warning disable S3264 // Subscribed by the shared ReaderChrome/ReaderPlatformChrome coordinators; Codacy's per-file analysis misses them.
    public event EventHandler<bool>? IsOpenChanged;
#pragma warning restore S3264

    private IPerushimSheetViewModel? ViewModel => BindingContext as IPerushimSheetViewModel;

    public PerushimSheet()
    {
        DebugLog.Write("[Startup] PerushimSheet InitializeComponent");
        InitializeComponent();
        _panelPanRecognizer = PerushimDragHandle.GestureRecognizers.OfType<PanGestureRecognizer>().Single();
#if WINDOWS
        _paneContrast = new PerushimPaneContrast(this, () => IsDocked);
#endif
        DebugLog.Write("[Startup] PerushimSheet constructed");
        if (Config.HomeUxPreview.Enabled)
        {
            PerushimHeading.Text = "הפירושים שיופיעו בפרק";
            PreviewInstructions.IsVisible = true;
        }
    }

    /// <summary>
    /// Toggles the sheet open/closed with a slide animation.
    /// </summary>
    /// <param name="hostHeight">Height of the host reader area (MainGrid).</param>
    /// <param name="maxExpandedHeight">
    /// Space for drag-up expansion below the reader toolbar.
    /// </param>
    public async Task ToggleAsync(double hostHeight, double maxExpandedHeight, double hostWidth, double dockedWidth)
    {
        SetOpen(!IsOpen);
        _isExpanded = false;
        _panInProgress = false;
        this.AbortAnimation(SheetHeightAnimation);

        ConfigureFrame(hostWidth, dockedWidth);
        UpdateHeights(hostHeight, maxExpandedHeight);
        if (Config.HomeUxPreview.Enabled)
        {
            ZIndex = 120; // Cover the dock (100), while menus (160) and the navigation picker (200) remain above this sheet.
        }

        if (IsOpen)
        {
            HeightRequest = _panelHeight;
            IsVisible = true;
            if (IsDocked)
            {
                TranslationY = 0;
                return;
            }

            TranslationY = _panelHeight;
            await this.TranslateToAsync(0, 0, 250, Easing.CubicOut);
        }
        else
        {
            SearchBar.Unfocus();
            if (IsDocked)
            {
                TranslationY = 0;
                IsVisible = false;
                return;
            }

            await this.TranslateToAsync(0, _panelHeight, 250, Easing.CubicIn);
            IsVisible = false;
        }
    }

    /// <summary>Updates the cap after a reader resize, preserving the sheet's expansion.</summary>
    public void Resize(double hostHeight, double maxExpandedHeight, double hostWidth, double dockedWidth)
    {
        if (!IsOpen) { return; }
        ConfigureFrame(hostWidth, dockedWidth);
        if (!UpdateHeights(hostHeight, maxExpandedHeight)) { return; }
        this.AbortAnimation(SheetHeightAnimation);
        if (_panInProgress)
        {
            var height = Math.Clamp(HeightRequest, _panelHeight, _expandedHeight);
            _panStartHeight += height - HeightRequest;
            HeightRequest = height;
            return;
        }
        HeightRequest = _isExpanded ? _expandedHeight : _panelHeight;
    }

    private bool IsDocked => PerushimSheetChrome.IsDocked(_dockedWidth);

    private void ConfigureFrame(double hostWidth, double dockedWidth)
    {
        var wasDocked = IsDocked;
        _hostWidth = Math.Max(0, hostWidth);
        _dockedWidth = Math.Max(0, dockedWidth);
        var handOffFocus = wasDocked && !IsDocked && ReaderChromeFocus.HasKeyboardFocus(PerushimCloseButton);
        PerushimDragGrip.IsVisible = !IsDocked;
        PerushimCloseButton.IsVisible = IsDocked;
        // Even an inert recognizer participates in WinUI hit testing, so docked
        // chrome detaches the bottom-sheet pan rather than merely declining it.
        PanRecognizerAttachment.SetActive(PerushimDragHandle, _panelPanRecognizer, !IsDocked);
#if WINDOWS
        _paneContrast.Update();
#endif
        if (IsDocked)
        {
            if (!wasDocked)
            {
                _panInProgress = false;
                this.CancelAnimations();
            }
            TranslationY = 0;
            // The one-sided inset already leaves exactly the companion width.
            // Capping as well would subtract the margin a second time on WinUI.
            MaximumWidthRequest = double.PositiveInfinity;
            Margin = new Thickness(Math.Max(0, _hostWidth - _dockedWidth), 0, 0, 0);
            StrokeShape = new Microsoft.Maui.Controls.Shapes.Rectangle();
            VerticalOptions = LayoutOptions.Fill;
            return;
        }

#if WINDOWS
        MaximumWidthRequest = DesktopLayout.ReaderSheetMaxWidth;
#else
        MaximumWidthRequest = double.PositiveInfinity;
#endif
        Margin = Thickness.Zero;
        StrokeShape = new Microsoft.Maui.Controls.Shapes.RoundRectangle
        {
            CornerRadius = new CornerRadius(PerushimSheetChrome.SheetTopCornerRadius, PerushimSheetChrome.SheetTopCornerRadius, 0, 0),
        };
        VerticalOptions = LayoutOptions.End;
        if (handOffFocus)
        {
            ReaderChromeFocus.RestoreFocusWithin(PerushimContentViewport);
        }
    }

    private bool UpdateHeights(double hostHeight, double maxExpandedHeight)
    {
        var panelHeight = IsDocked
            ? maxExpandedHeight
            : Math.Min(maxExpandedHeight, hostHeight * 0.33 + 90);
        const double layoutTolerance = 0.01;
        if (Math.Abs(panelHeight - _panelHeight) < layoutTolerance
            && Math.Abs(maxExpandedHeight - _expandedHeight) < layoutTolerance)
        {
            return false;
        }
        _panelHeight = panelHeight;
        _expandedHeight = maxExpandedHeight;
        return true;
    }

    /// <summary>Closes the sheet without animation (e.g. entering fullscreen).</summary>
    public void CloseImmediate()
    {
        if (!IsOpen)
        {
            return;
        }
        SetOpen(false);
        SearchBar.Unfocus();
        _isExpanded = false;
        _panInProgress = false;
        this.AbortAnimation(SheetHeightAnimation);
        IsVisible = false;
        TranslationY = 0;
    }

    // Hide the invoking control after WinUI's UIA Invoke callback has returned.
    private void OnCloseClicked(object? sender, EventArgs e) => Dispatcher.Dispatch(CloseImmediate);

    private void SetOpen(bool value)
    {
        if (IsOpen == value)
        {
            return;
        }
        IsOpen = value;
        IsOpenChanged?.Invoke(this, value);
    }

    private void OnPerushRowTapped(object? sender, TappedEventArgs e)
    {
        if (sender is BindableObject { BindingContext: Perush perush })
        {
            // The display-only CheckBox is input-transparent, so the keyboard
            // dismissal its handler performed moves to the row tap.
            _ = HideKeyboardAsync();
            ViewModel?.ToggleCheckedPerush(perush.Id);
        }
    }
    private void OnPerushCheckboxChanged(object? sender, CheckedChangedEventArgs e)
    {
        if (_isTogglingPerush)
        {
            return;
        }
        if (sender is not CheckBox checkBox)
        {
            return;
        }
        var grid = checkBox.Parent as Grid;
        var perush = grid?.BindingContext as Perush;
        var viewModel = ViewModel;
        if (perush == null || viewModel == null)
        {
            return;
        }

        bool wantChecked = e.Value;
        bool alreadyChecked = viewModel.IsPerushChecked(perush.Id);
        if (wantChecked == alreadyChecked)
        {
            return;
        }

        SearchBar.Unfocus();
        _isTogglingPerush = true;
        try
        {
            viewModel.ToggleCheckedPerush(perush.Id);
            checkBox.IsChecked = viewModel.IsPerushChecked(perush.Id);
        }
        finally
        {
            _isTogglingPerush = false;
        }
    }

    private void OnSearchSubmitted(object? sender, EventArgs e) => _ = HideKeyboardAsync();

    /// <summary>Dismisses the soft keyboard — iOS leaves it over the list otherwise.</summary>
    private async Task HideKeyboardAsync()
    {
        try
        {
            // Unfocus alone can leave the floating keyboard over the list.
            await SearchBar.HideSoftInputAsync(CancellationToken.None);
        }
        #pragma warning disable S2221 // Deliberate failure boundary: see the //NOSONAR note
        catch (Exception ex) //NOSONAR — failure boundary: keyboard dismissal is best-effort and must not crash the reader.
        {
            #pragma warning restore S2221
            Console.Error.WriteLine($"Could not dismiss perushim search keyboard: {ex}");
        }
        SearchBar.Unfocus();
    }

    private async void OnGoToPerushimSettingsClicked(object? sender, EventArgs e)
    {
        try
        {
            await PreferencesNavigation.StartPerushimDownloadAsync(ShellAppNavigator.Instance);
        }
        #pragma warning disable S2221 // Deliberate failure boundary: settings navigation failure is log-only
        catch (Exception ex) //NOSONAR — settings navigation failure is log-only.
        {
            #pragma warning restore S2221
            Console.Error.WriteLine($"Navigate to perushim settings failed: {ex}");
        }
    }

    /// <summary>
    /// Pan gesture on the sheet header: drag down dismisses at the default size
    /// (or collapses first when expanded), drag up expands toward full height.
    /// Velocity-based, so a fast flick completes the motion.
    /// </summary>
    private async void OnPanelPan(object? sender, PanUpdatedEventArgs e)
    {
        if (!IsOpen || IsDocked || (e.StatusType != GestureStatus.Started && !_panInProgress))
        {
            return;
        }

        const double dismissThreshold = 0.3;
        const double velocityThreshold = 800;

        switch (e.StatusType)
        {
            case GestureStatus.Started:
                _panInProgress = true;
                _panStartHeight = HeightRequest;
                _lastPanY = 0;
                _panVelocity.Begin();
                this.CancelAnimations();
                this.AbortAnimation(SheetHeightAnimation);
                break;

            case GestureStatus.Running:
                _lastPanY = e.TotalY;
                _panVelocity.Add(e.TotalY, DateTime.Now);

                if (e.TotalY > 0)
                {
                    if (_isExpanded)
                    {
                        HeightRequest = Math.Clamp(_panStartHeight - e.TotalY, _panelHeight, _expandedHeight);
                    }
                    else
                    {
                        TranslationY = e.TotalY;
                    }
                }
                else
                {
                    HeightRequest = Math.Clamp(_panStartHeight - e.TotalY, _panelHeight, _expandedHeight);
                }
                break;

            case GestureStatus.Completed:
            case GestureStatus.Canceled:
                _panInProgress = false;
                var velocity = _panVelocity.ReleaseVelocity(DateTime.Now);

                var dragY = TranslationY;
                var currentHeight = HeightRequest;

                if (_lastPanY > 0)
                {
                    if (_isExpanded)
                    {
                        var collapseThreshold = (_expandedHeight - _panelHeight) * dismissThreshold;
                        var heightDecrease = _panStartHeight - currentHeight;
                        var shouldCollapse = heightDecrease > collapseThreshold || velocity > velocityThreshold;

                        if (shouldCollapse)
                        {
                            _isExpanded = false;
                            AnimateHeightTo(_panelHeight);
                        }
                        else
                        {
                            AnimateHeightTo(_expandedHeight);
                        }
                    }
                    else
                    {
                        var positionThreshold = _panelHeight * dismissThreshold;
                        var shouldDismiss = dragY > positionThreshold || velocity > velocityThreshold;

                        if (shouldDismiss)
                        {
                            SearchBar.Unfocus();
                            await this.TranslateToAsync(0, _panelHeight, 200, Easing.CubicIn);
                            if (IsDocked) { return; }
                            IsVisible = false;
                            _isExpanded = false;
                            SetOpen(false);
                        }
                        else
                        {
                            await this.TranslateToAsync(0, 0, 200, Easing.CubicOut);
                        }
                    }
                }
                else
                {
                    var expandThreshold = (_expandedHeight - _panelHeight) * 0.3;
                    var heightIncrease = currentHeight - _panelHeight;
                    var shouldExpand = heightIncrease > expandThreshold || velocity > velocityThreshold;

                    if (shouldExpand && !_isExpanded)
                    {
                        _isExpanded = true;
                        AnimateHeightTo(_expandedHeight);
                    }
                    else if (!shouldExpand && _isExpanded)
                    {
                        AnimateHeightTo(_expandedHeight);
                    }
                    else if (!shouldExpand)
                    {
                        AnimateHeightTo(_panelHeight);
                    }
                }
                break;

            default:
                // No pan state to update for unexpected gesture statuses.
                break;
        }
    }

    private void AnimateHeightTo(double height) =>
        new Animation(value => HeightRequest = value, HeightRequest, height)
            .Commit(this, SheetHeightAnimation, length: 200, easing: Easing.CubicOut);
}
