using BibleOnSite.Helpers;
using Microsoft.Maui.Controls;
using Microsoft.UI.Input;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media;
using ScrollMode = Microsoft.UI.Xaml.Controls.ScrollMode;
using ScrollViewer = Microsoft.UI.Xaml.Controls.ScrollViewer;

namespace BibleOnSite;

internal sealed class ReaderPointerNavigation
{
    private const ManipulationModes SwipeMode =
        ManipulationModes.System | ManipulationModes.TranslateRailsX;

    private readonly VisualElement _surface;
    private readonly Func<int, bool> _tryNavigateUnit;
    private readonly ManipulationCompletedEventHandler _completed;
    private readonly PointerEventHandler _pressed;
    private UIElement? _platformElement;
    private ManipulationModes _originalMode;

    private ReaderPointerNavigation(VisualElement surface, Func<int, bool> tryNavigateUnit)
    {
        _surface = surface;
        _tryNavigateUnit = tryNavigateUnit;
        _completed = (_, args) => OnManipulationCompleted(args);
        _pressed = (_, args) => OnPointerPressed(args);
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
            previous.RemoveHandler(UIElement.PointerPressedEvent, _pressed);
            previous.ManipulationMode = _originalMode;
        }
        _platformElement = element;
        if (element is not null)
        {
            _originalMode = element.ManipulationMode;
            // The XAML recognizer owns horizontal drags while System lets the
            // native scroll controls keep vertical scrolling and inertia.
            element.ManipulationMode = SwipeMode;
            element.AddHandler(UIElement.ManipulationCompletedEvent, _completed, handledEventsToo: true);
            element.AddHandler(UIElement.PointerPressedEvent, _pressed, handledEventsToo: true);
        }
    }

    // DirectManipulation gives a contact inside a ScrollViewer to the viewer
    // unless an element below it also claims the gesture, so the surface's mode
    // alone never sees a swipe that starts on the text.
    private void OnPointerPressed(PointerRoutedEventArgs args)
    {
        for (var node = args.OriginalSource as DependencyObject;
            node is not null && !ReferenceEquals(node, _platformElement);
            node = VisualTreeHelper.GetParent(node))
        {
            if (node is ScrollViewer { HorizontalScrollMode: ScrollMode.Disabled, Content: UIElement content })
            {
                content.ManipulationMode = SwipeMode;
            }
        }
    }

    internal static int? SwipeDirection(PointerDeviceType pointer, Windows.Foundation.Point translation)
    {
        var device = pointer switch
        {
            PointerDeviceType.Touch => DesktopSwipeDevice.Touch,
            PointerDeviceType.Pen => DesktopSwipeDevice.Pen,
            _ => DesktopSwipeDevice.Other,
        };
        return DesktopTouchSwipeNavigator.Direction(device, translation.X, translation.Y);
    }

    private void OnManipulationCompleted(ManipulationCompletedRoutedEventArgs args)
    {
        if (SwipeDirection(args.PointerDeviceType, args.Cumulative.Translation) is { } direction
            && _tryNavigateUnit(direction))
        {
            args.Handled = true;
        }
    }
}
