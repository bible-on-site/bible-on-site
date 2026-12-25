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
    private readonly DesktopTouchSwipeNavigator _swipe = new();
    private readonly (RoutedEvent Event, PointerEventHandler Handler)[] _handlers;
    private UIElement? _platformElement;

    private ReaderPointerNavigation(VisualElement surface, Func<int, bool> tryNavigateUnit)
    {
        _surface = surface;
        _tryNavigateUnit = tryNavigateUnit;
        _handlers =
        [
            (UIElement.PointerPressedEvent, OnPressed),
            (UIElement.PointerMovedEvent, OnMoved),
            (UIElement.PointerReleasedEvent, OnReleased),
            (UIElement.PointerCanceledEvent, OnCanceled),
            (UIElement.PointerCaptureLostEvent, OnCaptureLost),
        ];
        surface.HandlerChanged += (_, _) => AttachPlatformHandler();
        surface.Loaded += (_, _) => AttachPlatformHandler();
        surface.Unloaded += (_, _) => _swipe.Reset();
        AttachPlatformHandler();
    }

    public static ReaderPointerNavigation Attach(VisualElement surface, Func<int, bool> tryNavigateUnit) =>
        new(surface, tryNavigateUnit);

    private void AttachPlatformHandler()
    {
        var element = _surface.Handler?.PlatformView as UIElement;
        if (ReferenceEquals(element, _platformElement)) { return; }

        _swipe.Reset();
        foreach (var (routedEvent, handler) in _handlers)
        {
            _platformElement?.RemoveHandler(routedEvent, handler);
            element?.AddHandler(routedEvent, handler, handledEventsToo: true);
        }
        _platformElement = element;
    }

    private void OnPressed(object sender, PointerRoutedEventArgs args)
    {
        var point = args.GetCurrentPoint(null);
        if (!point.IsInContact) { return; }

        var device = point.PointerDeviceType switch
        {
            PointerDeviceType.Touch => DesktopSwipeDevice.Touch,
            PointerDeviceType.Pen when !point.Properties.IsBarrelButtonPressed => DesktopSwipeDevice.Pen,
            _ => DesktopSwipeDevice.Other,
        };
        _swipe.Press(point.PointerId, device, point.Position.X, point.Position.Y);
    }

    private void OnMoved(object sender, PointerRoutedEventArgs args)
    {
        var point = args.GetCurrentPoint(null);
        _swipe.Move(point.PointerId, point.Position.X, point.Position.Y);
    }

    private void OnReleased(object sender, PointerRoutedEventArgs args)
    {
        // Root coordinates keep the physical delta independent of XAML RTL.
        var point = args.GetCurrentPoint(null);
        if (_swipe.Release(point.PointerId, point.Position.X, point.Position.Y) is { } direction
            && _tryNavigateUnit(direction))
        {
            args.Handled = true;
        }
    }

    private void OnCanceled(object sender, PointerRoutedEventArgs args) => _swipe.Cancel(args.Pointer.PointerId);

    private void OnCaptureLost(object sender, PointerRoutedEventArgs args)
    {
        // A row button may release capture before PointerReleased bubbles to us.
        if (args.GetCurrentPoint(null).IsInContact) { OnCanceled(sender, args); }
    }
}
