using BibleOnSite.Helpers;
using Microsoft.Maui.Controls;
using Microsoft.UI.Input;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Input;

namespace BibleOnSite;

internal sealed class ReaderPointerNavigation
{
    private readonly VisualElement _surface;
    private readonly Func<int, bool> _tryNavigateUnit;
    private readonly ManipulationCompletedEventHandler _completed;
    private UIElement? _platformElement;
    private ManipulationModes _originalMode;

    private ReaderPointerNavigation(VisualElement surface, Func<int, bool> tryNavigateUnit)
    {
        _surface = surface;
        _tryNavigateUnit = tryNavigateUnit;
        _completed = OnManipulationCompleted;
        surface.HandlerChanged += (_, _) => AttachPlatformHandler();
        surface.Loaded += (_, _) => AttachPlatformHandler();
        AttachPlatformHandler();
    }

    public static ReaderPointerNavigation Attach(VisualElement surface, Func<int, bool> tryNavigateUnit) =>
        new(surface, tryNavigateUnit);

    private void AttachPlatformHandler()
    {
        var element = _surface.Handler?.PlatformView as UIElement;
        if (ReferenceEquals(element, _platformElement)) { return; }

        if (_platformElement is { } previous)
        {
            previous.RemoveHandler(UIElement.ManipulationCompletedEvent, _completed);
            previous.ManipulationMode = _originalMode;
        }
        _platformElement = element;
        if (element is not null)
        {
            _originalMode = element.ManipulationMode;
            // The XAML recognizer owns horizontal drags while System lets the
            // native scroll controls keep vertical scrolling and inertia.
            element.ManipulationMode = ManipulationModes.System | ManipulationModes.TranslateRailsX;
            element.AddHandler(UIElement.ManipulationCompletedEvent, _completed, handledEventsToo: true);
        }
    }

    private void OnManipulationCompleted(object sender, ManipulationCompletedRoutedEventArgs args)
    {
        var device = args.PointerDeviceType switch
        {
            PointerDeviceType.Touch => DesktopSwipeDevice.Touch,
            PointerDeviceType.Pen => DesktopSwipeDevice.Pen,
            _ => DesktopSwipeDevice.Other,
        };
        var transform = (args.Container ?? (UIElement)sender).TransformToVisual(null);
        var origin = transform.TransformPoint(default);
        var end = transform.TransformPoint(args.Cumulative.Translation);
        if (DesktopTouchSwipeNavigator.Direction(device, end.X - origin.X, end.Y - origin.Y) is { } direction
            && _tryNavigateUnit(direction))
        {
            args.Handled = true;
        }
    }
}
