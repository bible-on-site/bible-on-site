using BibleOnSite.Helpers;
using Microsoft.Maui.Controls;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media;
using WScrollView = Microsoft.UI.Xaml.Controls.ScrollView;
using Windows.System;

namespace BibleOnSite;

/// <summary>
/// Windows pointer-wheel input for one reader surface (#2766). The handler is
/// attached to the reading surface itself — not the window — so navigation
/// chrome, dialogs, pickers, search panels and popup content keep their own
/// wheel behavior. Ordinary vertical scrolling keeps priority: while the
/// native scroll chain under the pointer can still move in the wheel
/// direction the event is left to it; once the content is at that edge, a
/// full physical wheel detent overflows into the existing previous/next-unit
/// command path shared with PgUp/PgDn.
/// </summary>
internal sealed class ReaderWheelNavigation
{
	private const double ScrollEdgeEpsilon = 1;

	private readonly VisualElement _surface;
	private readonly Func<int, bool> _tryNavigateUnit;
	private readonly DesktopWheelUnitAccumulator _accumulator = new();
	private readonly PointerEventHandler _pointerWheelChanged;
	private UIElement? _platformElement;

	private ReaderWheelNavigation(VisualElement surface, Func<int, bool> tryNavigateUnit)
	{
		_surface = surface;
		_tryNavigateUnit = tryNavigateUnit;
		_pointerWheelChanged = OnPointerWheelChanged;
		_surface.HandlerChanged += (_, _) => AttachPlatformHandler();
		_surface.Loaded += (_, _) => AttachPlatformHandler();
		AttachPlatformHandler();
	}

	/// <summary>
	/// Attaches wheel overflow navigation to a MAUI reading surface. The
	/// surface's own event subscriptions keep the returned coordinator alive;
	/// returning it keeps ownership explicit for callers that need one.
	/// </summary>
	public static ReaderWheelNavigation Attach(VisualElement surface, Func<int, bool> tryNavigateUnit) =>
		new(surface, tryNavigateUnit);

	private void AttachPlatformHandler()
	{
		var element = _surface.Handler?.PlatformView as UIElement;
		if (ReferenceEquals(element, _platformElement))
		{
			return;
		}

		if (_platformElement is not null)
		{
			_platformElement.RemoveHandler(UIElement.PointerWheelChangedEvent, _pointerWheelChanged);
		}
		_platformElement = element;
		if (_platformElement is not null)
		{
			// The inner ItemsView/ScrollViewer marks wheel input handled while
			// it scrolls. handledEventsToo lets the reader boundary see that
			// same event and decide only whether the scroll chain had room.
			// The handler never re-routes or rewrites a scrollable event.
			_platformElement.AddHandler(UIElement.PointerWheelChangedEvent, _pointerWheelChanged, handledEventsToo: true);
		}
	}

	private void OnPointerWheelChanged(object sender, PointerRoutedEventArgs args)
	{
		var properties = args.GetCurrentPoint(null).Properties;
		var wheelDelta = properties.MouseWheelDelta;
		var scrollDirection = wheelDelta < 0 ? 1 : -1;
		// Null means the pointer rests on fixed reader chrome (a unit heading,
		// the gutters around a column) outside every reading pane. Ordinary
		// surface input owns the wheel there exactly like a pane that can
		// still scroll — it neither navigates nor carries partial detents.
		var paneCanScroll = _platformElement is { } boundary
			? CanScrollContent(args.OriginalSource as DependencyObject, scrollDirection, boundary)
			: null;
		if (_accumulator.Feed(
			wheelDelta,
			properties.IsHorizontalMouseWheel,
			args.KeyModifiers != VirtualKeyModifiers.None,
			inputOverflowsEdge: paneCanScroll == false) is { } direction
			&& _tryNavigateUnit(direction))
		{
			args.Handled = true;
		}
	}

	/// <summary>
	/// Whether the innermost vertical reading pane in the source's native
	/// ancestry can still scroll in <paramref name="direction"/> (+1 down,
	/// -1 up), or null when the ancestry holds no reading pane at all.
	/// Horizontal panes are skipped because they have no vertical scrollable
	/// extent; the walk stops at the reader boundary so an outer Shell
	/// surface never claims the reader's wheel.
	/// </summary>
	private static bool? CanScrollContent(DependencyObject? source, int direction, UIElement boundary)
	{
		for (var current = source; current is not null; current = VisualTreeHelper.GetParent(current))
		{
			if (CanScrollVertically(current, direction) is { } canScroll)
			{
				return canScroll;
			}
			if (ReferenceEquals(current, boundary))
			{
				break;
			}
		}
		return null;
	}

	/// <summary>
	/// WinUI has two vertical panes: legacy ScrollViewer and the ScrollView
	/// used by ItemsView collections. A pane whose horizontal extent dominates
	/// its vertical one (the unit carousel) is not a vertical reading pane.
	/// A vertical pane whose content fits entirely has no room in either
	/// direction, so it already sits at both edges and overflows immediately.
	/// </summary>
	private static bool? CanScrollVertically(DependencyObject element, int direction)
	{
		switch (element)
		{
			case ScrollViewer scrollViewer
				when scrollViewer.VerticalScrollMode != Microsoft.UI.Xaml.Controls.ScrollMode.Disabled
					&& scrollViewer.ScrollableWidth <= scrollViewer.ScrollableHeight + ScrollEdgeEpsilon:
				return direction > 0
					? scrollViewer.VerticalOffset < scrollViewer.ScrollableHeight - ScrollEdgeEpsilon
					: scrollViewer.VerticalOffset > ScrollEdgeEpsilon;
			case WScrollView scrollView
				when scrollView.VerticalScrollMode != Microsoft.UI.Xaml.Controls.ScrollingScrollMode.Disabled
					&& scrollView.ScrollableWidth <= scrollView.ScrollableHeight + ScrollEdgeEpsilon:
				return direction > 0
					? scrollView.VerticalOffset < scrollView.ScrollableHeight - ScrollEdgeEpsilon
					: scrollView.VerticalOffset > ScrollEdgeEpsilon;
			default:
				return null;
		}
	}
}
