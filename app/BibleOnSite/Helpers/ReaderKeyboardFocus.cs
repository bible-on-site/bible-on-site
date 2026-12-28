namespace BibleOnSite.Helpers;

internal static class ReaderKeyboardFocus
{
    public static bool IsWithin(VisualElement surface)
    {
#if WINDOWS
        if (surface.Handler?.PlatformView is Microsoft.UI.Xaml.UIElement root && root.XamlRoot is { } xamlRoot)
        {
            for (var current = Microsoft.UI.Xaml.Input.FocusManager.GetFocusedElement(xamlRoot) as Microsoft.UI.Xaml.DependencyObject;
                current is not null;
                current = Microsoft.UI.Xaml.Media.VisualTreeHelper.GetParent(current))
            {
                if (ReferenceEquals(current, root)) { return true; }
            }
            return false;
        }
#endif
        return surface.IsFocused;
    }

    public static bool MoveTo(VisualElement surface)
    {
#if WINDOWS
        if (surface.Handler?.PlatformView is Microsoft.UI.Xaml.UIElement root)
        {
            return root.Focus(Microsoft.UI.Xaml.FocusState.Keyboard)
                || Microsoft.UI.Xaml.Input.FocusManager.FindFirstFocusableElement(root) is Microsoft.UI.Xaml.UIElement first
                    && first.Focus(Microsoft.UI.Xaml.FocusState.Keyboard);
        }
#endif
        return surface.Focus();
    }
}
