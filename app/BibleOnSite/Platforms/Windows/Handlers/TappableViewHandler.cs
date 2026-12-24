using BibleOnSite.Controls;
using BibleOnSite.Helpers;
using Microsoft.Maui.Handlers;
using Microsoft.Maui.Platform;
using AccessibilityView = Microsoft.UI.Xaml.Automation.Peers.AccessibilityView;
using VisualTreeHelper = Microsoft.UI.Xaml.Media.VisualTreeHelper;
using Microsoft.UI.Xaml.Controls;
using AutomationProperties = Microsoft.UI.Xaml.Automation.AutomationProperties;
using CoreVirtualKeyStates = Windows.UI.Core.CoreVirtualKeyStates;
using InputKeyboardSource = Microsoft.UI.Input.InputKeyboardSource;
using KeyRoutedEventArgs = Microsoft.UI.Xaml.Input.KeyRoutedEventArgs;
using PointerEventHandler = Microsoft.UI.Xaml.Input.PointerEventHandler;
using VirtualKey = Windows.System.VirtualKey;

namespace BibleOnSite.Handlers;

/// <summary>
/// Wraps a <see cref="TappableView"/> in a native WinUI Button (#3252).
/// The MAUI content (row/card/chip visuals) is hosted as the Button's
/// content, so the platform supplies tab focus, Enter/Space activation,
/// pointer hover/pressed visuals, the keyboard focus rectangle and a UIA
/// Invoke pattern — the capabilities a gesture-only container cannot
/// expose. The automation name comes from SemanticProperties.Description
/// when authored and otherwise from the row's own visible text.
/// </summary>
public sealed class TappableViewHandler : ViewHandler<TappableView, Microsoft.UI.Xaml.Controls.Button>
{
	private const double MouseHoldSlopDips = 12;
	private readonly PressGestureTracker _mouseHoldPress = new();
	private Microsoft.UI.Xaml.DispatcherTimer? _mouseHoldTimer;
	private int _pendingPointerPressCount;
	private PointerEventHandler? _pointerPressedHandler;

	public static readonly IPropertyMapper<TappableView, TappableViewHandler> Mapper =
		new PropertyMapper<TappableView, TappableViewHandler>(ViewMapper)
		{
			[nameof(TappableView.Content)] = MapContent,
			[SemanticProperties.DescriptionProperty.PropertyName] = MapPresentation,
			[SemanticProperties.HintProperty.PropertyName] = MapPresentation,
			[ToolTipProperties.TextProperty.PropertyName] = MapPresentation,
		};

	public TappableViewHandler() : base(Mapper)
	{
	}

	protected override Microsoft.UI.Xaml.Controls.Button CreatePlatformView() => NativeRowButton.Create();

	protected override void ConnectHandler(Microsoft.UI.Xaml.Controls.Button platformView)
	{
		base.ConnectHandler(platformView);
		platformView.Click += OnButtonClick;
		platformView.RightTapped += OnButtonRightTapped;
		_pointerPressedHandler = OnButtonPointerPressed;
		platformView.AddHandler(Microsoft.UI.Xaml.UIElement.PointerPressedEvent, _pointerPressedHandler, handledEventsToo: true);
		platformView.PointerMoved += OnButtonPointerMoved;
		platformView.PointerReleased += OnButtonPointerEnded;
		platformView.PointerCanceled += OnButtonPointerEnded;
		platformView.PointerCaptureLost += OnButtonPointerCaptureLost;
		platformView.KeyDown += OnButtonKeyDown;
		// The name is collected from the row's visible text — refresh it on
		// the events that precede a screen-reader or pointer query so text
		// bound or changed after connect (filter chips, summaries) reads
		// current rather than stale.
		platformView.Loaded += OnPlatformEvent;
		platformView.GotFocus += OnPlatformEvent;
		platformView.PointerEntered += OnPlatformEvent;
		VirtualView.BindingContextChanged += OnVirtualViewBindingContextChanged;
		MapContent(this, VirtualView);
		MapPresentation(this, VirtualView);
	}

	protected override void DisconnectHandler(Microsoft.UI.Xaml.Controls.Button platformView)
	{
		platformView.Click -= OnButtonClick;
		platformView.RightTapped -= OnButtonRightTapped;
		if (_pointerPressedHandler is not null)
		{
			platformView.RemoveHandler(Microsoft.UI.Xaml.UIElement.PointerPressedEvent, _pointerPressedHandler);
			_pointerPressedHandler = null;
		}
		StopMouseHoldTimer();
		platformView.PointerMoved -= OnButtonPointerMoved;
		platformView.PointerReleased -= OnButtonPointerEnded;
		platformView.PointerCanceled -= OnButtonPointerEnded;
		platformView.PointerCaptureLost -= OnButtonPointerCaptureLost;
		platformView.KeyDown -= OnButtonKeyDown;
		platformView.Loaded -= OnPlatformEvent;
		platformView.GotFocus -= OnPlatformEvent;
		platformView.PointerEntered -= OnPlatformEvent;
		VirtualView.BindingContextChanged -= OnVirtualViewBindingContextChanged;
		platformView.Content = null;
		base.DisconnectHandler(platformView);
	}

	private void OnButtonClick(object sender, Microsoft.UI.Xaml.RoutedEventArgs e)
	{
		// Click carries no activation source. Pointer presses are the row's
		// ordinary tap action; keyboard and UIA Invoke get the row's explicit
		// keyboard action when one is wired, so a pasuk opens its focused
		// surface instead of merely starting a pointer-oriented audio preview.
		var pointerDriven = _pendingPointerPressCount > 0;
		if (_pendingPointerPressCount > 0)
		{
			_pendingPointerPressCount--;
		}
		if (_mouseHoldPress.ConsumeLongPress())
		{
			return;
		}
		if (pointerDriven || !VirtualView.SendKeyboardActivated())
		{
			VirtualView.SendActivated();
		}
	}

	private void OnButtonPointerPressed(object sender, Microsoft.UI.Xaml.Input.PointerRoutedEventArgs e)
	{
		// Only primary mouse presses can become Button.Click. Right/middle
		// mouse presses neither capture nor click, so counting them would make
		// the next keyboard or UIA activation inherit a stale pointer press.
		if (sender is not Microsoft.UI.Xaml.UIElement element)
		{
			return;
		}

		var point = e.GetCurrentPoint(element);
		var properties = point.Properties;
		if (properties.IsRightButtonPressed || properties.IsMiddleButtonPressed || properties.IsBarrelButtonPressed ||
			(e.Pointer.PointerDeviceType == Microsoft.UI.Input.PointerDeviceType.Mouse && !properties.IsLeftButtonPressed))
		{
			return;
		}

		_pendingPointerPressCount++;
		// WinUI turns touch/pen press-and-hold into RightTapped, but mouse
		// devices generally do not produce that gesture.
		if (e.Pointer.PointerDeviceType == Microsoft.UI.Input.PointerDeviceType.Mouse &&
			VirtualView.HasSecondaryActivation)
		{
			_mouseHoldPress.Begin(point.Position.X, point.Position.Y, MouseHoldSlopDips);
			StartMouseHoldTimer();
		}
	}

	private void OnButtonPointerMoved(object sender, Microsoft.UI.Xaml.Input.PointerRoutedEventArgs e)
	{
		if (!_mouseHoldPress.IsPressed ||
			e.Pointer.PointerDeviceType != Microsoft.UI.Input.PointerDeviceType.Mouse ||
			sender is not Microsoft.UI.Xaml.UIElement element)
		{
			return;
		}

		var point = e.GetCurrentPoint(element).Position;
		_mouseHoldPress.Move(point.X, point.Y, isScrolling: false);
		if (!_mouseHoldPress.IsPressed)
		{
			StopMouseHoldTimer();
		}
	}

	private void OnButtonPointerEnded(object sender, Microsoft.UI.Xaml.Input.PointerRoutedEventArgs e)
	{
		if (e.Pointer.PointerDeviceType != Microsoft.UI.Input.PointerDeviceType.Mouse)
		{
			return;
		}

		_mouseHoldPress.End();
		StopMouseHoldTimer();
	}

	private void StartMouseHoldTimer()
	{
		StopMouseHoldTimer();
		var timer = new Microsoft.UI.Xaml.DispatcherTimer
		{
			Interval = TimeSpan.FromMilliseconds(ReaderGestureTiming.LongPressDurationMs)
		};
		timer.Tick += OnMouseHoldTimerTick;
		_mouseHoldTimer = timer;
		timer.Start();
	}

	private void StopMouseHoldTimer()
	{
		if (_mouseHoldTimer is not { } timer)
		{
			return;
		}

		timer.Stop();
		timer.Tick -= OnMouseHoldTimerTick;
		_mouseHoldTimer = null;
	}

	private void OnMouseHoldTimerTick(object? _, object __)
	{
		StopMouseHoldTimer();
		if (!VirtualView.HasSecondaryActivation)
		{
			return;
		}

		_mouseHoldPress.DispatchLongPress(
			_mouseHoldPress.PressId,
			action => action(),
			() => VirtualView.SendSecondaryActivated(),
			() => false);
	}

	private void OnButtonPointerCaptureLost(object sender, Microsoft.UI.Xaml.Input.PointerRoutedEventArgs e)
	{
		StopMouseHoldTimer();
		_mouseHoldPress.Cancel();
		// A release that becomes Click is processed before this queued cleanup,
		// a canceled capture leaves no stale press behind for a later keyboard
		// or UIA activation to inherit.
		if (sender is Microsoft.UI.Xaml.Controls.Button button)
		{
			button.DispatcherQueue.TryEnqueue(() =>
			{
				_pendingPointerPressCount = 0;
				_mouseHoldPress.ConsumeLongPress();
			});
		}
	}

	private void OnButtonRightTapped(object sender, Microsoft.UI.Xaml.Input.RightTappedRoutedEventArgs e) =>
		e.Handled = VirtualView.SendSecondaryActivated();

	private void OnButtonKeyDown(object sender, KeyRoutedEventArgs e)
	{
		var controlDown = InputKeyboardSource.GetKeyStateForCurrentThread(VirtualKey.Control)
			.HasFlag(CoreVirtualKeyStates.Down);
		if (e.Key == VirtualKey.C && controlDown)
		{
			e.Handled = VirtualView.SendCopyActivated();
			return;
		}

		var shiftDown = InputKeyboardSource.GetKeyStateForCurrentThread(VirtualKey.Shift)
			.HasFlag(CoreVirtualKeyStates.Down);
		if (e.Key == VirtualKey.Application || (e.Key == VirtualKey.F10 && shiftDown))
		{
			e.Handled = VirtualView.SendSecondaryActivated();
		}
	}

	private void OnPlatformEvent(object sender, Microsoft.UI.Xaml.RoutedEventArgs e) => MapPresentation(this, VirtualView);

	private void OnVirtualViewBindingContextChanged(object? sender, EventArgs e)
	{
		// CollectionView recycles the same row control for a new item. Recompose
		// after the binding pass so the native Button and the ItemsView automation
		// name do not keep the previous row's text. The typed handler properties
		// throw after teardown, so use the nullable interface view while checking
		// whether this queued refresh still belongs to the connected row.
		var handler = (Microsoft.Maui.IElementHandler)this;
		if (handler.PlatformView is not Microsoft.UI.Xaml.Controls.Button button ||
			handler.VirtualView is not TappableView view)
		{
			return;
		}

		button.DispatcherQueue.TryEnqueue(() =>
		{
			if (ReferenceEquals(handler.PlatformView, button) && ReferenceEquals(handler.VirtualView, view))
			{
				MapPresentation(this, view);
			}
		});
	}

	private static void MapContent(TappableViewHandler handler, TappableView view)
	{
		if (handler.PlatformView is { } button && handler.MauiContext is { } context)
		{
			NativeRowButton.SetContent(button, view.Content, context);
		}
	}

	private static void MapPresentation(TappableViewHandler handler, TappableView view)
	{
		if (handler.PlatformView is not { } button)
		{
			return;
		}

		var description = SemanticProperties.GetDescription(view) as string;
		var name = !string.IsNullOrWhiteSpace(description)
			? description
			: AccessibleContentText.ComposeName(view);
		var hint = SemanticProperties.GetHint(view) as string ?? string.Empty;
		AutomationProperties.SetName(button, name);
		AutomationProperties.SetHelpText(button, hint);
		for (var parent = VisualTreeHelper.GetParent(button); parent is not null; parent = VisualTreeHelper.GetParent(parent))
		{
			if (parent is Microsoft.UI.Xaml.Controls.ItemContainer container)
			{
				// Collection rows receive focus on their WinUI ItemContainer rather
				// than this inner Button, so expose the same row action there.
				if (!string.IsNullOrWhiteSpace(name))
				{
					AutomationProperties.SetName(container, name);
				}
				AutomationProperties.SetHelpText(container, hint);
				AutomationProperties.SetAccessibilityView(container, AccessibilityView.Control);
				break;
			}
		}
		ToolTipService.SetToolTip(button, ToolTipProperties.GetText(view));
	}
}
