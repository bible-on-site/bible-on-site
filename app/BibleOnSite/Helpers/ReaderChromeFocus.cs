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

    internal static bool RestoreFocusWithin(VisualElement surface)
    {
#if WINDOWS
        if (surface.Handler?.PlatformView is Microsoft.UI.Xaml.UIElement root)
        {
            return root.Focus(Microsoft.UI.Xaml.FocusState.Keyboard)
                || Microsoft.UI.Xaml.Input.FocusManager.FindFirstFocusableElement(root) is Microsoft.UI.Xaml.UIElement first
                    && first.Focus(Microsoft.UI.Xaml.FocusState.Keyboard);
        }
#endif
        return RestoreFocus(surface);
    }
}
