using BibleOnSite.Helpers;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media;

namespace BibleOnSite;

/// <summary>
/// Windows keyboard-focus contract for the in-tree modal overlays (the unit
/// pickers, #2766). Unlike a real dialog these overlays share the window's
/// focus scope with the page behind them, so without intervention focus
/// stays on the hidden page, Tab walks controls the scrim covers, and
/// closing strands the keyboard user wherever the press happened to land.
///
/// The scope applies three behaviors to one MAUI overlay element:
///
/// - Containment: the overlay's platform container gets
///   <see cref="UIElement.TabFocusNavigation"/> = Cycle once realized, so
///   Tab and Shift+Tab wrap at the modal edges instead of walking the
///   covered page behind the scrim.
/// - Entry: when the overlay opens, the focused element is captured once as
///   the restore target and focus moves to the caller's semantic entry target
///   (the picker's current selection row). The overlay's IsVisible edge
///   lands before the platform tree realizes the newly visible controls.
///   Entry retries like the flyout rows in DesktopWindowChrome, and stops
///   the moment focus arrives by any path, never yanking it back after the
///   user has chosen a target.
/// - Restoration: when the overlay closes, focus returns to the captured
///   element while it is still inside the popup or lost — never when it has
///   legitimately moved elsewhere (the decision matrix lives in the pure
///   <see cref="PopupFocusPlan"/>).
/// </summary>
internal sealed class PopupFocusScope
{
    private const int MaxFocusEntryAttempts = 10;
    private const int FocusEntryRetryMilliseconds = 50;

    private readonly VisualElement _popup;
    private readonly VisualElement? _entryTarget;
    private object? _restoreTarget;
    private bool _hasRestoreTarget;
    private int _session;

    public PopupFocusScope(VisualElement popup, VisualElement? entryTarget = null)
    {
        _popup = popup;
        _entryTarget = entryTarget;
        popup.HandlerChanged += OnHandlerChanged;
        ApplyContainment();
    }

    private void OnHandlerChanged(object? sender, EventArgs e) => ApplyContainment();

    private void ApplyContainment()
    {
        if (_popup.Handler?.PlatformView is UIElement element)
        {
            element.TabFocusNavigation = KeyboardNavigationMode.Cycle;
        }
    }

    /// <summary>The overlay opened: capture focus once, then hand it inside.</summary>
    public void Entered()
    {
        _session++;
        if (PlatformView()?.XamlRoot is not { } xamlRoot)
        {
            return;
        }

        if (PopupFocusPlan.ShouldCaptureRestoreTarget(_hasRestoreTarget))
        {
            _restoreTarget = FocusManager.GetFocusedElement(xamlRoot);
            _hasRestoreTarget = true;
            DebugLog.Write($"[PopupFocus] enter capture={DescribeFocus(_restoreTarget)}");
        }

        _ = FocusEntryLoopAsync(_session);
    }

    /// <summary>
    /// The overlay is closing. Runs before the IsVisible edge so the focus
    /// transfer happens while both trees are still realized — no limbo frame
    /// where focus sits inside collapsed content.
    /// </summary>
    public void Exited()
    {
        _session++;
        var target = _restoreTarget;
        _restoreTarget = null;
        _hasRestoreTarget = false;
        if (target is not UIElement restoreElement || PlatformView() is not { } platform)
        {
            DebugLog.Write($"[PopupFocus] exit without restore target={DescribeFocus(target)}");
            return;
        }

        var location = LocateFocus(platform);
        var shouldRestore = PopupFocusPlan.ShouldRestoreFocus(hasRestoreTarget: true, location);
        var restored = shouldRestore && restoreElement.Focus(FocusState.Keyboard);
        DebugLog.Write($"[PopupFocus] exit location={location} target={DescribeFocus(target)} shouldRestore={shouldRestore} restored={restored}");
    }

    private UIElement? PlatformView() => _popup.Handler?.PlatformView as UIElement;

    private async Task FocusEntryLoopAsync(int session)
    {
        for (var attempt = 0; attempt < MaxFocusEntryAttempts; attempt++)
        {
            if (session != _session || PlatformView() is not { } platform)
            {
                return;
            }

            DebugLog.Write($"[DEBUG-uia2] entry before locate attempt={attempt}");
            var focusWithinPopup = LocateFocus(platform) == PopupFocusLocation.Inside;
            DebugLog.Write($"[DEBUG-uia2] entry after locate attempt={attempt} focusWithinPopup={focusWithinPopup} visible={_popup.IsVisible}");
            if (!PopupFocusPlan.ShouldAttemptFocusEntry(_popup.IsVisible, focusWithinPopup))
            {
                return;
            }

            DebugLog.Write($"[DEBUG-uia2] entry before resolve attempt={attempt}");
            var target = ResolveEntryTarget(platform, attempt);
            DebugLog.Write($"[DEBUG-uia2] entry after resolve attempt={attempt} target={DescribeFocus(target)}");
            var focusAccepted = target?.Focus(FocusState.Keyboard) == true;
            DebugLog.Write($"[DEBUG-uia2] entry after focus attempt={attempt} accepted={focusAccepted}");
            var locationAfter = LocateFocus(platform);
            DebugLog.Write($"[DEBUG-uia2] entry after second locate attempt={attempt} location={locationAfter}");
            DebugLog.Write($"[PopupFocus] entry attempt={attempt} target={DescribeFocus(target)} actual={DescribeFocus(FocusedObject(platform))} accepted={focusAccepted} visible={_popup.IsVisible} location={locationAfter}");
            if (locationAfter == PopupFocusLocation.Inside)
            {
                return;
            }

            await Task.Delay(FocusEntryRetryMilliseconds);
        }
    }

    private UIElement? ResolveEntryTarget(UIElement platform, int attempt)
    {
        // Collection controls realize their item containers after the popup's
        // visibility edge. Give the caller's semantic entry target nearly the
        // whole realization window instead of accepting a footer button (or a
        // collapsed empty-view host) merely because it materialized first.
        // the final attempt falls back to the tree's ordinary first stop.
        if (_entryTarget is not null && attempt < MaxFocusEntryAttempts - 1)
        {
            return _entryTarget.Handler?.PlatformView is UIElement preferred && IsWithin(platform, preferred)
                ? ResolvePreferredEntryTarget(preferred)
                : null;
        }

        return FocusManager.FindFirstFocusableElement(platform) as UIElement;
    }

    private static UIElement? ResolvePreferredEntryTarget(UIElement preferred)
    {
        if (preferred is not Microsoft.UI.Xaml.Controls.ListView listView)
        {
            return preferred;
        }

        // Focusing the legacy FormsListView itself lands on its zero-sized
        // EmptyViewContentControl even when the list has rows; focus the
        // realized row container instead. The selected row is the natural
        // entry point in a preselected cascading picker, with the first row
        // as the deterministic fallback.
        return VisibleContainer(listView.ContainerFromItem(listView.SelectedItem) as UIElement)
            ?? VisibleContainer(listView.ContainerFromIndex(0) as UIElement);
    }

    private static UIElement? VisibleContainer(UIElement? container) =>
        container is not null && IsEffectivelyVisible(container) ? container : null;

    private static PopupFocusLocation LocateFocus(UIElement platform)
    {
        if (FocusedObject(platform) is not { } focused)
        {
            return PopupFocusLocation.Lost;
        }

        if (!IsWithin(platform, focused))
        {
            return PopupFocusLocation.Outside;
        }

        // Hidden focus is not a successful modal entry or a legitimate outside
        // hand-off. In particular, the compatibility list handler keeps a
        // zero-sized EmptyViewContentControl in the tree and WinUI can briefly
        // report focus there while row containers are still materializing.
        return IsEffectivelyVisible(focused) ? PopupFocusLocation.Inside : PopupFocusLocation.Lost;
    }

    private static DependencyObject? FocusedObject(UIElement platform) =>
        platform.XamlRoot is { } xamlRoot
            ? FocusManager.GetFocusedElement(xamlRoot) as DependencyObject
            : null;

    private static bool IsEffectivelyVisible(DependencyObject element)
    {
        if (element is FrameworkElement framework
            && (framework.ActualWidth <= 0 || framework.ActualHeight <= 0))
        {
            return false;
        }

        for (DependencyObject? current = element; current is not null; current = VisualTreeHelper.GetParent(current))
        {
            if (current is UIElement uiElement && uiElement.Visibility != Microsoft.UI.Xaml.Visibility.Visible)
            {
                return false;
            }
        }

        return true;
    }

    private static string DescribeFocus(object? focused)
    {
        if (focused is null)
        {
            return "<null>";
        }

        if (focused is not DependencyObject node)
        {
            return focused.GetType().Name;
        }

        var chain = new List<string>();
        for (DependencyObject? current = node; current is not null && chain.Count < 8; current = VisualTreeHelper.GetParent(current))
        {
            var type = current.GetType().Name;
            chain.Add(current is FrameworkElement { Name.Length: > 0 } element ? $"{type}#{element.Name}" : type);
        }

        return string.Join(" <- ", chain);
    }

    private static bool IsWithin(DependencyObject scope, DependencyObject node)
    {
        for (DependencyObject? current = node; current is not null; current = VisualTreeHelper.GetParent(current))
        {
            if (ReferenceEquals(current, scope))
            {
                return true;
            }
        }

        return false;
    }
}
