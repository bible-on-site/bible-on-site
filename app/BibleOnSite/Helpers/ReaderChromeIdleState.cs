namespace BibleOnSite.Helpers;

/// <summary>Focus containment for chrome whose idle animation must never strand keyboard users.</summary>
internal static class ReaderChromeFocus
{
    internal static bool HasKeyboardFocus(VisualElement chrome)
    {
#if WINDOWS
        var xamlRoot = (chrome.Handler?.PlatformView as Microsoft.UI.Xaml.UIElement)?.XamlRoot
            ?? chrome.GetVisualTreeDescendants()
                .Select(descendant => (descendant as VisualElement)?.Handler?.PlatformView as Microsoft.UI.Xaml.UIElement)
                .FirstOrDefault(native => native?.XamlRoot is not null)?.XamlRoot;
        if (xamlRoot is not null
            && Microsoft.UI.Xaml.Input.FocusManager.GetFocusedElement(xamlRoot) is Microsoft.UI.Xaml.DependencyObject focused
            && ContainsNativeElement(chrome, focused))
        {
            return true;
        }
#endif
        return chrome.IsFocused || chrome.GetVisualTreeDescendants().OfType<VisualElement>().Any(child => child.IsFocused);
    }

#if WINDOWS
    /// <summary>
    /// Whether a native object belongs to this logical subtree, including a
    /// rehosted subtree whose own root handler has no live native parent chain.
    /// </summary>
    internal static bool ContainsNativeElement(VisualElement chrome, Microsoft.UI.Xaml.DependencyObject element)
    {
        if (chrome.Handler?.PlatformView is Microsoft.UI.Xaml.DependencyObject chromeRoot)
        {
            for (Microsoft.UI.Xaml.DependencyObject? node = element; node is not null;
                 node = Microsoft.UI.Xaml.Media.VisualTreeHelper.GetParent(node))
            {
                if (Equals(node, chromeRoot))
                {
                    return true;
                }
            }
        }

        return Equals(chrome.Handler?.PlatformView, element)
            || chrome.GetVisualTreeDescendants()
                .OfType<VisualElement>()
                .Any(child => Equals(child.Handler?.PlatformView, element));
    }
#endif

    /// <summary>
    /// In-tree overlays share the window focus scope. Move focus out before
    /// their visibility edge whenever it is still inside the disappearing surface.
    /// </summary>
    internal static bool RestoreFocusIfInside(VisualElement fallback, params VisualElement?[] surfaces)
    {
        if (!surfaces.Any(surface => surface is not null && HasKeyboardFocus(surface)))
        {
            return false;
        }

        return RestoreFocus(fallback);
    }

    /// <summary>Moves keyboard focus to a visible fallback previously chosen by the caller.</summary>
    internal static bool RestoreFocus(VisualElement fallback)
    {
#if WINDOWS
        if (fallback.Handler?.PlatformView is Microsoft.UI.Xaml.UIElement native
            && native.Focus(Microsoft.UI.Xaml.FocusState.Keyboard))
        {
            return true;
        }
#endif
        return fallback.Focus();
    }
}

internal readonly record struct ReaderScrollEdges(bool AtStart, bool AtEnd)
{
    private const double EdgeTolerance = 0.5;

    internal static ReaderScrollEdges? FromOffsets(double offset, double start, double end)
    {
        if (!double.IsFinite(offset) || !double.IsFinite(start) || !double.IsFinite(end))
        {
            return null;
        }

        // A short reading has room for both bars even during native overscroll.
        if (end - start <= EdgeTolerance)
        {
            return new(true, true);
        }
        return new(offset <= start + EdgeTolerance, offset >= end - EdgeTolerance);
    }
}

/// <summary>Reading starts with controls visible; a drag arms idle hiding after release.</summary>
public sealed class ReaderChromeIdleState
{
    internal static string AutomationPinEnvironmentVariable => "BIBLE_E2E_READER_CHROME_PINNED";

    public static long CooldownMilliseconds => 1800;
    // iOS Appium queries can outlive the user-scale cooldown on a loaded CI
    // host; suite launches pin chrome instead of widening interaction budgets.
    private readonly bool _automationPinned =
        Environment.GetEnvironmentVariable(AutomationPinEnvironmentVariable) == "1";
    public bool IsVisible { get; private set; } = true;
    public bool IsDragging { get; private set; }
    public bool HasInteracted { get; private set; }
    private long _lastActivity;

    public void Reset()
    {
        IsVisible = true;
        IsDragging = HasInteracted = false;
        _lastActivity = 0;
    }

    public void Reveal(long now)
    {
        IsVisible = true;
        _lastActivity = now;
    }

    public void DragStarted(long now)
    {
        HasInteracted = IsDragging = true;
        Reveal(now);
    }

    public void DragEnded(long now)
    {
        if (!IsDragging) { return; }
        IsDragging = false;
        _lastActivity = now;
    }

    public void NoteScroll(long now)
    {
        HasInteracted = true;
        Reveal(now);
    }

    public bool Tick(long now, bool keepVisible)
    {
        if (keepVisible || _automationPinned) { Reveal(now); }
        else if (HasInteracted && !IsDragging && now - _lastActivity >= CooldownMilliseconds)
        {
            IsVisible = false;
        }
        return IsVisible;
    }

    internal (bool Toolbar, bool Dock) GetVisibility(ReaderScrollEdges? edges) =>
        !IsVisible && edges is { } readingPosition
            ? (readingPosition.AtStart, readingPosition.AtEnd) : (true, true);
}
