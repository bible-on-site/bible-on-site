using System.Collections;
using Microsoft.Maui.Controls;
using Microsoft.UI.Xaml.Input;
using MauiTappedEventArgs = Microsoft.Maui.Controls.TappedEventArgs;
using WItemsView = Microsoft.UI.Xaml.Controls.ItemsView;
using ItemsViewItemInvokedEventArgs = Microsoft.UI.Xaml.Controls.ItemsViewItemInvokedEventArgs;
using CoreVirtualKeyStates = Windows.UI.Core.CoreVirtualKeyStates;
using InputKeyboardSource = Microsoft.UI.Input.InputKeyboardSource;
using VirtualKey = Windows.System.VirtualKey;

namespace BibleOnSite;

/// <summary>
/// Windows keyboard contract for scripture rows inside MAUI CollectionView.
/// WinUI's ItemsView keeps keyboard focus on the item container rather than
/// descending into the row's native Button: Tab enters the collection once,
/// arrows move the current item, and Enter/Space activate the current row.
/// Lists whose rows are all activatable can also use WinUI item invocation;
/// lists interleaving non-actionable headings keep that native invocation off
/// so those headings do not advertise a dead UIA Invoke action. The row Button
/// still owns pointer input; this adapter gives the container focus the same
/// activation, selection and copy actions without making every pasuk a
/// separate Tab stop.
/// </summary>
internal sealed class ReaderItemsViewKeyboard
{
	private static readonly BindableProperty AdapterProperty = BindableProperty.CreateAttached(
		"ReaderItemsViewKeyboard", typeof(ReaderItemsViewKeyboard), typeof(ReaderItemsViewKeyboard), null);

	private readonly CollectionView _view;
	private Func<object?, object?> _itemParameter = static _ => null;
	private EventHandler<MauiTappedEventArgs> _keyboardActivated = static (_, _) => { };
	private EventHandler<MauiTappedEventArgs> _secondaryActivated = static (_, _) => { };
	private EventHandler<MauiTappedEventArgs> _copyActivated = static (_, _) => { };
	private bool _nativeInvokeEnabled;
	private WItemsView? _itemsView;
	private readonly KeyEventHandler _keyDownHandler;

	private ReaderItemsViewKeyboard(CollectionView view)
	{
		_view = view;
		_keyDownHandler = OnKeyDown;
		_view.HandlerChanged += (_, _) => AttachPlatformView();
		_view.Loaded += (_, _) => AttachPlatformView();
	}

	/// <summary>
	/// Attaches the collection's keyboard container actions. Repeated calls
	/// update the one adapter for that collection, so carousel cells can be
	/// realized or reloaded without accumulating native handlers.
	/// </summary>
	public static void Attach(
		CollectionView view,
		Func<object?, object?> itemParameter,
		EventHandler<MauiTappedEventArgs> keyboardActivated,
		EventHandler<MauiTappedEventArgs> secondaryActivated,
		EventHandler<MauiTappedEventArgs> copyActivated,
		bool nativeInvokeEnabled)
	{
		if (view.GetValue(AdapterProperty) is not ReaderItemsViewKeyboard keyboard)
		{
			keyboard = new ReaderItemsViewKeyboard(view);
			view.SetValue(AdapterProperty, keyboard);
		}

		keyboard._itemParameter = itemParameter;
		keyboard._keyboardActivated = keyboardActivated;
		keyboard._secondaryActivated = secondaryActivated;
		keyboard._copyActivated = copyActivated;
		keyboard._nativeInvokeEnabled = nativeInvokeEnabled;
		keyboard.AttachPlatformView();
	}

	private void AttachPlatformView()
	{
		var itemsView = _view.Handler?.PlatformView as WItemsView;
		if (ReferenceEquals(itemsView, _itemsView))
		{
			if (_itemsView is not null)
			{
				_itemsView.IsItemInvokedEnabled = _nativeInvokeEnabled;
			}
			return;
		}

		DetachPlatformView();
		_itemsView = itemsView;
		if (itemsView is null)
		{
			return;
		}

		itemsView.IsItemInvokedEnabled = _nativeInvokeEnabled;
		itemsView.ItemInvoked += OnItemInvoked;
		// ItemContainer consumes Enter/Space while processing the bubbling
		// KeyDown event. PreviewKeyDown tunnels from ItemsView to the focused
		// container first, so mixed lists can activate actionable pasuk rows
		// without enabling a dead native invoke action on heading rows.
		itemsView.PreviewKeyDown += _keyDownHandler;
	}

	private void DetachPlatformView()
	{
		if (_itemsView is null)
		{
			return;
		}

		_itemsView.ItemInvoked -= OnItemInvoked;
		_itemsView.PreviewKeyDown -= _keyDownHandler;
		_itemsView.IsItemInvokedEnabled = false;
		_itemsView = null;
	}

	private void OnItemInvoked(WItemsView sender, ItemsViewItemInvokedEventArgs e)
	{
		var item = UnwrapInvokedItem(e.InvokedItem);
		if (item is null || _itemParameter(item) is not { } parameter)
		{
			return;
		}

		// UIA Invoke runs inside the automation provider callback. Opening the
		// focused-pasuk surface after that callback returns keeps UIA out of the
		// visual-tree mutation it triggered; Enter/Space already run outside it.
		var invokedView = _view;
		sender.DispatcherQueue.TryEnqueue(() =>
		{
			if (!ReferenceEquals(_itemsView, sender) ||
				!ReferenceEquals(invokedView.Handler?.PlatformView, sender))
			{
				return;
			}

			_keyboardActivated(invokedView, new MauiTappedEventArgs(parameter));
		});
	}

	private void OnKeyDown(object sender, KeyRoutedEventArgs e)
	{
		if (!HasItemContainerFocus() || ItemAtCurrentIndex() is not { } item)
		{
			return;
		}

		if (e.Key is VirtualKey.Enter or VirtualKey.Space)
		{
			// Uniformly activatable lists still use the native ItemInvoked path.
			// Activating here as well would enqueue the same row twice.
			if (!_nativeInvokeEnabled)
			{
				e.Handled = Invoke(_keyboardActivated, item);
			}
			return;
		}

		var controlDown = InputKeyboardSource.GetKeyStateForCurrentThread(VirtualKey.Control)
			.HasFlag(CoreVirtualKeyStates.Down);
		if (e.Key == VirtualKey.C && controlDown)
		{
			e.Handled = Invoke(_copyActivated, item);
			return;
		}

		var shiftDown = InputKeyboardSource.GetKeyStateForCurrentThread(VirtualKey.Shift)
			.HasFlag(CoreVirtualKeyStates.Down);
		if (e.Key == VirtualKey.Application || (e.Key == VirtualKey.F10 && shiftDown))
		{
			e.Handled = Invoke(_secondaryActivated, item);
		}
	}

	private bool HasItemContainerFocus()
	{
		return _itemsView?.XamlRoot is { } xamlRoot &&
			FocusManager.GetFocusedElement(xamlRoot) is Microsoft.UI.Xaml.Controls.ItemContainer;
	}

	private bool Invoke(EventHandler<MauiTappedEventArgs> handler, object? item)
	{
		if (_itemParameter(item) is not { } parameter)
		{
			return false;
		}

		handler(_view, new MauiTappedEventArgs(parameter));
		return true;
	}

	private object? ItemAtCurrentIndex()
	{
		var index = _itemsView?.CurrentItemIndex ?? -1;
		return index < 0 ? null : ItemAt(_view.ItemsSource, index);
	}

	private static object? ItemAt(IEnumerable? source, int index)
	{
		if (source is IList list)
		{
			return index < list.Count ? list[index] : null;
		}
		if (source is null)
		{
			return null;
		}

		var position = 0;
		foreach (var item in source)
		{
			if (position++ == index)
			{
				return item;
			}
		}
		return null;
	}

	/// <summary>
	/// MAUI's WinUI handler wraps templated rows in an item-context object.
	/// The old context type is public; the handler2 context is internal, so
	/// reading its public Item property by name keeps this adapter independent
	/// of that implementation detail while still using the exact invoked row.
	/// </summary>
	private static object? UnwrapInvokedItem(object? invokedItem)
	{
		if (invokedItem is Microsoft.Maui.Controls.Platform.ItemTemplateContext context)
		{
			return context.Item;
		}
		if (invokedItem is not null && invokedItem.GetType().FullName == "Microsoft.Maui.Controls.Handlers.Items2.ItemTemplateContext2")
		{
			return invokedItem.GetType().GetProperty("Item")?.GetValue(invokedItem);
		}
		return invokedItem;
	}
}
