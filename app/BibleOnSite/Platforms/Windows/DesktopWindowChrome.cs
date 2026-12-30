using BibleOnSite.Helpers;
using BibleOnSite.Services;
using Microsoft.Maui.Storage;
using Microsoft.UI.Input;
using Microsoft.UI.System;
using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Input;
using WinRT.Interop;
using Windows.Foundation;
using Windows.System;
using Windows.UI.ViewManagement;
using KeyboardAccelerator = Microsoft.UI.Xaml.Input.KeyboardAccelerator;
using MauiWindow = Microsoft.Maui.Controls.Window;
using WinWindow = Microsoft.UI.Xaml.Window;

namespace BibleOnSite;

/// <summary>
/// Shared Windows desktop layer attached once per MAUI window (#2766):
///
/// - Keyboard shortcuts on the window content root: Alt+Left and the mouse
///   Back button ride the same Back pipeline as the title-bar button
///   (flyout → page surfaces → in-app navigation); Esc peels transient
///   surfaces only and never navigates; Ctrl+F opens the reader search;
///   F11 toggles the reader's fullscreen presentation; PgUp/PgDn and free
///   Left/Right arrows step reading units in the Hebrew RTL direction.
/// - Initial focus: after every Shell navigation, the current page's
///   <see cref="IWindowsDesktopSurface.FocusInitialElement"/> runs so a
///   keyboard-only session lands on a real focus target.
/// - Window placement: applies the persisted or default bounds at window
///   creation (before the platform window exists, so there is no visible
///   jump), tracks the normal (non-maximized) frame while running, and
///   persists "rect|maximized" on destroy — a maximized close restores
///   maximized with its previous normal rect.
///
/// The per-page triplicated Alt+Left wiring (Perek/Parasha/Masora
/// WindowsBack partials) was consolidated here; pages opt in by
/// implementing <see cref="IWindowsDesktopSurface"/>.
/// </summary>
internal sealed class DesktopWindowChrome
{
	private const string PlacementPreferenceKey = "BibleOnSite.WindowsWindowPlacement";

	private readonly MauiWindow _window;
	private readonly AppShell _shell;
	private readonly HashSet<Page> _focusHookedPages = new();
	private Button? _titleBarNavigationButton;
	private Microsoft.UI.Xaml.Controls.NavigationView? _measuredNavigationView;
	private bool _navigationViewWidthEvaluationQueued;
	private double _pendingNavigationViewWidth;

	private AppWindow? _appWindow;
	private ThemeSettings? _themeSettings;
	private readonly UISettings _uiSettings = new();
	private DesktopRect _lastNormalBounds;
	private bool _hasNormalBounds;
	private bool _pendingMaximized;
	private IntPtr _hwnd;
	private IntPtr _topmostHwnd;
	private bool _topmostApplied;
	// The window's last Restored/Maximized state — Minimized is reported on
	// close too, so the saved "maximized" bit must not read it directly.
	private OverlappedPresenterState _lastNonMinimizedState = OverlappedPresenterState.Restored;

	private DesktopWindowChrome(MauiWindow window, AppShell shell)
	{
		_window = window;
		_shell = shell;
	}

	/// <summary>
	/// Applies window minimums + saved/default placement (safe to call
	/// before the platform window exists — bounds are queued onto the MAUI
	/// Window and applied when it is created) and hooks the one-time
	/// platform wiring.
	/// </summary>
	public static DesktopWindowChrome Attach(MauiWindow window, AppShell shell)
	{
		var chrome = new DesktopWindowChrome(window, shell);
		window.MinimumWidth = WindowPlacementPlan.MinWindowWidth;
		window.MinimumHeight = WindowPlacementPlan.MinWindowHeight;
		chrome.ApplyInitialPlacement();
		window.HandlerChanged += chrome.OnWindowHandlerChanged;
		window.Destroying += chrome.OnDestroying;
		// The adaptive nav pane locks above the breakpoint and releases below
		// it; the width set by ApplyInitialPlacement is already the first data
		// point, so evaluate immediately, not only on later resizes.
		window.SizeChanged += chrome.OnWindowSizeChanged;
		chrome.ApplyNavPaneWidth();
		shell.Navigated += chrome.OnNavigated;
		// CompleteStartup swaps the loading ShellContent's page in place —
		// not a navigation — so the startup reader's focus only arrives via
		// the CurrentPage property change.
		shell.PropertyChanged += chrome.OnShellPropertyChanged;
		shell.HandlerChanged += chrome.OnShellHandlerChanged;
		// The always-on-top opt-in applies the moment the stored choice
		// changes — including the bulk Load() notification that lands after
		// the window already exists (#2766).
		PreferencesService.Instance.PreferencesChanged += chrome.OnPreferencesChanged;
		return chrome;
	}

	/// <summary>
	/// Connects the title-bar hamburger so the window chrome can move focus
	/// into an opening overlay and return it there when the overlay dismisses
	/// (#3923). App.xaml.cs creates the button after Attach because the title
	/// bar itself needs this chrome instance for Back.
	/// </summary>
	internal void SetTitleBarNavigationButton(Button navigationButton) =>
		_titleBarNavigationButton = navigationButton;

	/// <summary>
	/// Every Shell page draws the shared top-bar hamburger, so the native
	/// NavigationView pane toggle in the title bar was a second menu button
	/// with an English UIA name ("Open Navigation") that swapped sides with
	/// the title-bar Back between root and pushed pages. MAUI re-shows it on
	/// flyout/navigation updates, hence the property callback.
	///
	/// The same holds for the native NavigationView back arrow: every page
	/// hides the Shell nav bar (<c>NavBarIsVisible=false</c>), so
	/// <see cref="BackChromePolicy.ShowNavBarBack"/>'s Windows carve-out never
	/// reaches it and it rendered beside the title-bar Back on every pushed
	/// page — the duplicate the owner reported (#2766). The window title bar
	/// is the one Windows Back, so the native arrow is collapsed
	/// unconditionally and clamped against MAUI's toolbar-driven re-shows.
	/// </summary>
	private void OnShellHandlerChanged(object? sender, EventArgs e)
	{
		UnhookMeasuredNavigationView();
		if (sender is Shell { Handler.PlatformView: Microsoft.UI.Xaml.Controls.NavigationView nav })
		{
			nav.IsPaneToggleButtonVisible = false;
			nav.RegisterPropertyChangedCallback(
				Microsoft.UI.Xaml.Controls.NavigationView.IsPaneToggleButtonVisibleProperty,
				static (d, _) =>
				{
					if (d is Microsoft.UI.Xaml.Controls.NavigationView { IsPaneToggleButtonVisible: true } view)
					{
						view.IsPaneToggleButtonVisible = false;
					}
				});

			// ClearValue severs the Toolbar binding MAUI puts on the native
			// view so its back-visibility stops following the Shell toolbar.
			// The arrow is then pinned collapsed, and the callback re-asserts
			// it whenever a later template pass or toolbar update pushes a
			// visible value again.
			nav.ClearValue(Microsoft.UI.Xaml.Controls.NavigationView.IsBackButtonVisibleProperty);
			nav.IsBackButtonVisible = Microsoft.UI.Xaml.Controls.NavigationViewBackButtonVisible.Collapsed;
			nav.RegisterPropertyChangedCallback(
				Microsoft.UI.Xaml.Controls.NavigationView.IsBackButtonVisibleProperty,
				static (d, _) =>
				{
					if (d is Microsoft.UI.Xaml.Controls.NavigationView
						{ IsBackButtonVisible: not Microsoft.UI.Xaml.Controls.NavigationViewBackButtonVisible.Collapsed } view)
					{
						view.IsBackButtonVisible = Microsoft.UI.Xaml.Controls.NavigationViewBackButtonVisible.Collapsed;
					}
				});

			// WinUI raises the window size event before the Shell's final client
			// layout. The NavigationView's own size is the settled client width,
			// so it owns breakpoint re-evaluation once measured and on every later
			// resize (#3923).
			_measuredNavigationView = nav;
			nav.SizeChanged += OnNavigationViewSizeChanged;
			ApplyNavPaneWidth(nav.ActualWidth);
		}
	}

	private void OnNavigationViewSizeChanged(object sender, Microsoft.UI.Xaml.SizeChangedEventArgs e)
	{
		_pendingNavigationViewWidth = e.NewSize.Width;
		if (_navigationViewWidthEvaluationQueued || sender is not Microsoft.UI.Xaml.Controls.NavigationView nav)
		{
			return;
		}

		// Mutating IsPaneOpen inside NavigationView's own layout notification can
		// re-enter WinUI measure and crash the process. The size still comes from
		// the native event, but the pane update runs after that layout pass.
		_navigationViewWidthEvaluationQueued = true;
		nav.DispatcherQueue.TryEnqueue(() =>
		{
			_navigationViewWidthEvaluationQueued = false;
			ApplyNavPaneWidth(_pendingNavigationViewWidth);
		});
	}

	private void UnhookMeasuredNavigationView()
	{
		if (_measuredNavigationView is { } nav)
		{
			nav.SizeChanged -= OnNavigationViewSizeChanged;
			_measuredNavigationView = null;
		}
	}

	#region Placement

	private void ApplyInitialPlacement()
	{
		// Before the platform window exists, per-monitor scale is
		// unavailable — the primary display's density is the right
		// approximation because Windows creates new windows on the
		// primary work area.
		var density = DeviceDisplay.MainDisplayInfo.Density;
		var primary = DisplayArea.Primary.WorkArea;
		var workArea = new DesktopRect(primary.X / density, primary.Y / density,
			primary.Width / density, primary.Height / density);

		DesktopRect bounds;
		if (WindowPlacementPlan.TryParse(
				Preferences.Default.Get<string?>(PlacementPreferenceKey, null),
				out var saved, out var maximized))
		{
			// Always clamp onto the display the rect overlaps most: a saved
			// position intersecting a work area by a single pixel still needs
			// MinVisibleEdge of title bar somewhere reachable. For a rect
			// already inside a display the clamp is a no-op, and a rect on no
			// display falls back to the primary work area.
			var workAreas = AllWorkAreas(density);
			bounds = WindowPlacementPlan.ClampToBestDisplay(saved, workAreas, workArea);
			_pendingMaximized = maximized;
		}
		else
		{
			bounds = WindowPlacementPlan.InitialPlacement(workArea);
		}

		_window.X = bounds.X;
		_window.Y = bounds.Y;
		_window.Width = bounds.Width;
		_window.Height = bounds.Height;
		_lastNormalBounds = bounds;
		_hasNormalBounds = true;
	}

	/// <summary>
	/// Every display's work area in dips — an empty list when the WinRT
	/// display enumeration itself faults (session locked, driver reset),
	/// because a placement nicety must never block app startup.
	/// </summary>
	private static List<DesktopRect> AllWorkAreas(double density)
	{
		try
		{
			return DisplayArea.FindAll()
				.Select(d => new DesktopRect(d.WorkArea.X / density, d.WorkArea.Y / density,
					d.WorkArea.Width / density, d.WorkArea.Height / density))
				.ToList();
		}
		#pragma warning disable S2221 // Deliberate failure boundary: display enumeration must never block startup
		catch (Exception) //NOSONAR — fall back to the primary work area below.
		{
			#pragma warning restore S2221
			return [];
		}
	}

	private void TrackWindowChanges()
	{
		if (_appWindow is null)
		{
			return;
		}

		_appWindow.Changed += OnAppWindowChanged;
	}

	private void OnAppWindowChanged(AppWindow sender, AppWindowChangedEventArgs args)
	{
		if (_appWindow?.Presenter is not OverlappedPresenter presenter)
		{
			return;
		}

		if (presenter.State is OverlappedPresenterState.Restored or OverlappedPresenterState.Maximized)
		{
			_lastNonMinimizedState = presenter.State;
		}

		// A presenter swap re-asserts the chosen z-order band: the
		// always-on-top opt-in must survive fullscreen/presenter transitions
		// and a normal window must never come back topmost (#2766).
		if (args.DidPresenterChange)
		{
			ApplyTopmost(force: true);
		}

		// The MAUI Window's own X/Y/Width/Height report the maximized frame
		// while maximized, so the "normal" rect only updates while restored.
		if (presenter.State == OverlappedPresenterState.Restored
			&& (args.DidPositionChange || args.DidSizeChange))
		{
			_lastNormalBounds = new DesktopRect(_window.X, _window.Y, _window.Width, _window.Height);
			_hasNormalBounds = true;
		}
	}

	private void SavePlacement()
	{
		if (_appWindow?.Presenter is not OverlappedPresenter presenter)
		{
			return;
		}

		// A minimized close reports Minimized, not the state the window had
		// before minimizing — the remembered state decides the saved flag so
		// a maximized-then-minimized close still restores maximized.
		var maximized = presenter.State == OverlappedPresenterState.Maximized
			|| (presenter.State == OverlappedPresenterState.Minimized
				&& _lastNonMinimizedState == OverlappedPresenterState.Maximized);
		if (presenter.State == OverlappedPresenterState.Restored)
		{
			_lastNormalBounds = new DesktopRect(_window.X, _window.Y, _window.Width, _window.Height);
			_hasNormalBounds = true;
		}

		if (!_hasNormalBounds)
		{
			return;
		}

		Preferences.Default.Set(PlacementPreferenceKey,
			WindowPlacementPlan.Serialize(_lastNormalBounds, maximized));
	}

	private void OnDestroying(object? sender, EventArgs e)
	{
		SavePlacement();
		UnhookMeasuredNavigationView();
		if (_themeSettings is not null)
		{
			_themeSettings.Changed -= OnThemeSettingsChanged;
			_themeSettings = null;
		}
		PreferencesService.Instance.PreferencesChanged -= OnPreferencesChanged;
	}

	private void OnPreferencesChanged(object? sender, EventArgs e) => ApplyTopmost();

	private void OnWindowSizeChanged(object? sender, EventArgs e) => ApplyNavPaneWidth();

	/// <summary>
	/// Measures the real Shell client width and the native open-pane width,
	/// then lets the pure plan decide whether docking still leaves the reader
	/// enough viewport (#3923). Window.Width includes chrome the NavigationView
	/// never receives; once the native view reports its own size, that settled
	/// client measurement wins over the earlier Shell/frame fallback.
	/// </summary>
	private void ApplyNavPaneWidth(double? measuredClientWidth = null)
	{
		var clientWidth = measuredClientWidth is > 0
			? measuredClientWidth.Value
			: _shell.Width > 0 ? _shell.Width : _window.Width;
		var paneWidth = _shell.Handler?.PlatformView is Microsoft.UI.Xaml.Controls.NavigationView nav &&
			nav.OpenPaneLength > 0
			? nav.OpenPaneLength
			: _shell.FlyoutWidth;
		_shell.ApplyNavPaneWidth(clientWidth, paneWidth);
	}

	#endregion

	#region Platform wiring

	private void OnWindowHandlerChanged(object? sender, EventArgs e)
	{
		if (sender is not MauiWindow { Handler.PlatformView: WinWindow platformWindow })
		{
			return;
		}

		_appWindow = platformWindow.AppWindow;
		_hwnd = WindowNative.GetWindowHandle(platformWindow);
		AttachContrastThemeTracking();

		if (_pendingMaximized
			&& _appWindow?.Presenter is OverlappedPresenter presenter)
		{
			presenter.Maximize();
			_pendingMaximized = false;
		}

		TrackWindowChanges();
		AttachAccelerators(platformWindow);
		AttachMouseBack(platformWindow);
		ApplyTopmost();
	}

	/// <summary>
	/// Contrast themes do not map onto MAUI's Light/Dark resource axis. Track
	/// the real window theme and choose the authored palette whose ink/surface
	/// polarity matches the system window color; otherwise WinUI's contrast
	/// text backplates can put explicit black ink on a black plate. Returning
	/// to <see cref="AppTheme.Unspecified"/> restores normal system theme
	/// following when contrast mode turns off.
	/// </summary>
	private void AttachContrastThemeTracking()
	{
		if (_themeSettings is null && _appWindow is not null)
		{
			_themeSettings = ThemeSettings.CreateForWindowId(_appWindow.Id);
			_themeSettings.Changed += OnThemeSettingsChanged;
		}

		ApplyContrastTheme();
	}

	#pragma warning disable S1172 // The ThemeSettings.Changed TypedEventHandler signature requires the args parameter.
	private void OnThemeSettingsChanged(ThemeSettings sender, object _) =>
	#pragma warning restore S1172
		_shell.Dispatcher.Dispatch(() => ApplyContrastTheme(sender));

	private void ApplyContrastTheme()
	{
		if (_themeSettings is not null)
		{
			ApplyContrastTheme(_themeSettings);
		}
	}

	private void ApplyContrastTheme(ThemeSettings settings)
	{
		if (Microsoft.Maui.Controls.Application.Current is null)
		{
			return;
		}

		var windowColor = settings.HighContrast
			? _uiSettings.UIElementColor(UIElementType.Window)
			: default;
		var theme = HighContrastThemePolicy.ForWindowColor(
			settings.HighContrast, windowColor.R, windowColor.G, windowColor.B);
		// UserAppTheme itself ignores an unchanged assignment.
		Microsoft.Maui.Controls.Application.Current.UserAppTheme = theme;
	}

	/// <summary>
	/// Pushes the stored always-on-top choice onto the Win32 z-order band
	/// (#2766). Runs once the platform HWND exists, on every preference
	/// change (the bulk <see cref="PreferencesService.Load"/> notification
	/// re-asserts a stored opt-in after startup), and forced after a
	/// presenter swap. The band is a window style, so maximize/restore and
	/// Snap keep it; only an explicit preference write or a presenter
	/// transition re-asserts it. No-op until the HWND exists.
	/// </summary>
	private void ApplyTopmost(bool force = false)
	{
		if (_hwnd == IntPtr.Zero)
		{
			return;
		}

		var wanted = PreferencesService.Instance.AlwaysOnTop;
		// The cached band only counts for the HWND it was pushed onto — a
		// replaced window handler must re-apply even when the value matches.
		if (!force && wanted == _topmostApplied && _topmostHwnd == _hwnd)
		{
			return;
		}

		if (WindowZOrder.SetTopMost(_hwnd, wanted))
		{
			_topmostApplied = wanted;
			_topmostHwnd = _hwnd;
		}
	}

	private void AttachAccelerators(WinWindow platformWindow)
	{
		if (platformWindow.Content is not UIElement owner)
		{
			return;
		}

		owner.KeyboardAccelerators.Add(Accelerator(VirtualKey.Left, VirtualKeyModifiers.Menu, OnBackAcceleratorInvoked));
		owner.KeyboardAccelerators.Add(Accelerator(VirtualKey.Escape, VirtualKeyModifiers.None, OnEscapeAcceleratorInvoked));
		owner.KeyboardAccelerators.Add(Accelerator(VirtualKey.F, VirtualKeyModifiers.Control, OnSearchAcceleratorInvoked));
		owner.KeyboardAccelerators.Add(Accelerator(VirtualKey.F11, VirtualKeyModifiers.None, OnFullscreenAcceleratorInvoked));
		owner.KeyboardAccelerators.Add(Accelerator(VirtualKey.Left, VirtualKeyModifiers.None, OnLeftUnitAcceleratorInvoked));
		owner.KeyboardAccelerators.Add(Accelerator(VirtualKey.Right, VirtualKeyModifiers.None, OnRightUnitAcceleratorInvoked));
		owner.KeyboardAccelerators.Add(Accelerator(VirtualKey.PageUp, VirtualKeyModifiers.None, OnPrevUnitAcceleratorInvoked));
		owner.KeyboardAccelerators.Add(Accelerator(VirtualKey.PageDown, VirtualKeyModifiers.None, OnNextUnitAcceleratorInvoked));
	}

	private static KeyboardAccelerator Accelerator(
		VirtualKey key, VirtualKeyModifiers modifiers,
		TypedEventHandler<KeyboardAccelerator, KeyboardAcceleratorInvokedEventArgs> invoked)
	{
		var accelerator = new KeyboardAccelerator { Key = key, Modifiers = modifiers };
		accelerator.Invoked += invoked;
		return accelerator;
	}

	private void AttachMouseBack(WinWindow platformWindow)
	{
		if (platformWindow.Content is UIElement owner)
		{
			owner.PointerPressed += OnPreviewPointerPressed;
		}
	}

	private void OnPreviewPointerPressed(object sender, PointerRoutedEventArgs args)
	{
		var kind = args.GetCurrentPoint(null).Properties.PointerUpdateKind;
		if (kind == PointerUpdateKind.XButton1Pressed)
		{
			args.Handled = true;
			RunBack();
		}
	}

	private void OnBackAcceleratorInvoked(KeyboardAccelerator sender, KeyboardAcceleratorInvokedEventArgs args)
	{
		args.Handled = true;
		RunBack();
	}

	private void OnEscapeAcceleratorInvoked(KeyboardAccelerator sender, KeyboardAcceleratorInvokedEventArgs args)
	{
		args.Handled = RunEscape();
	}

	private async void OnSearchAcceleratorInvoked(KeyboardAccelerator sender, KeyboardAcceleratorInvokedEventArgs args)
	{
		if (_shell.CurrentPage is IWindowsSearchSurface search)
		{
			args.Handled = true;
			await search.OpenDesktopSearchAsync();
		}
	}

	private void OnFullscreenAcceleratorInvoked(KeyboardAccelerator sender, KeyboardAcceleratorInvokedEventArgs args)
	{
		if (!_shell.IsFlyoutOverlayOpen && _shell.CurrentPage is IWindowsFullscreenSurface reader)
		{
			args.Handled = true;
			reader.ToggleDesktopFullscreen();
		}
	}

	private void OnLeftUnitAcceleratorInvoked(KeyboardAccelerator sender, KeyboardAcceleratorInvokedEventArgs args) =>
		args.Handled = TryNavigateUnit(DesktopUnitNavigation.DirectionForHorizontalArrow(isLeftArrow: true));

	private void OnRightUnitAcceleratorInvoked(KeyboardAccelerator sender, KeyboardAcceleratorInvokedEventArgs args) =>
		args.Handled = TryNavigateUnit(DesktopUnitNavigation.DirectionForHorizontalArrow(isLeftArrow: false));

	private void OnNextUnitAcceleratorInvoked(KeyboardAccelerator sender, KeyboardAcceleratorInvokedEventArgs args) =>
		args.Handled = TryNavigateUnit(1);

	private void OnPrevUnitAcceleratorInvoked(KeyboardAccelerator sender, KeyboardAcceleratorInvokedEventArgs args) =>
		args.Handled = TryNavigateUnit(-1);

	/// <summary>
	/// PgUp/PgDn and the horizontal arrows step one reading unit (#2766).
	/// These stay KeyboardAccelerators rather than preview key hooks: WinUI
	/// walks key processing along the focus path, so a child control can
	/// claim caret movement, inner navigation or scrolling before this
	/// window layer sees the key. The remaining guard is the page's: it
	/// must be a unit-nav surface with no transient overlay up, mirrored by
	/// the flyout check that already gates F11. An unhandled press bubbles on.
	/// </summary>
	private bool TryNavigateUnit(int direction) =>
		!_shell.IsFlyoutOverlayOpen
		&& _shell.CurrentPage is IWindowsUnitNavSurface reader
		&& reader.TryNavigateUnit(direction);

	/// <summary>
	/// Back ordering shared by Alt+Left and the mouse Back button. The
	/// flyout is topmost: while it is presented Back closes it and nothing
	/// underneath is touched. Then the page peels its own transient
	/// surfaces; only when nothing was dismissed does the press become
	/// in-app navigation through the same IWindow.BackButtonClicked
	/// pipeline as the title-bar button (which owns the exit confirmation).
	/// Internal so the title-bar button rides this same ordering.
	/// </summary>
	internal void RunBack()
	{
		// A blocking dialog owns the input layer before anything else — a
		// Back that reached the window while one is open peels it (the
		// safe-dismiss result) instead of navigating away underneath it.
		if (Controls.AppDialogPopup.TryDismissTopmost())
		{
			return;
		}

		var overlayOpen = _shell.IsFlyoutOverlayOpen;
		var surfaceDismissed = !overlayOpen
			&& (_shell.CurrentPage as IWindowsDesktopSurface)?.DismissTopmostSurface() == true;

		var route = DesktopInputPlan.EvaluateBack(
			overlayOpen, surfaceDismissed, _shell.Navigation.NavigationStack.Count > 1);
		if (route == DesktopBackRoute.CloseFlyout)
		{
			_shell.FlyoutIsPresented = false;
		}
		else if (route == DesktopBackRoute.NavigateBack)
		{
			_ = ((Microsoft.Maui.IWindow)_window).BackButtonClicked();
		}
	}

	/// <summary>
	/// Escape only peels transient layers — it never navigates and never
	/// exits, mirroring how Windows dialogs behave.
	/// </summary>
	private bool RunEscape()
	{
		if (Controls.AppDialogPopup.TryDismissTopmost())
		{
			return true;
		}

		var overlayOpen = _shell.IsFlyoutOverlayOpen;
		var surfaceDismissed = !overlayOpen
			&& (_shell.CurrentPage as IWindowsDesktopSurface)?.DismissTopmostSurface() == true;
		if (!DesktopInputPlan.EvaluateEscape(overlayOpen, surfaceDismissed))
		{
			return false;
		}

		if (overlayOpen)
		{
			_shell.FlyoutIsPresented = false;
		}

		return true;
	}

	#endregion

	#region Initial focus

	private void OnNavigated(object? sender, ShellNavigatedEventArgs e) => FocusCurrentPage();

	private void OnShellPropertyChanged(object? sender, System.ComponentModel.PropertyChangedEventArgs e)
	{
		if (e.PropertyName == nameof(Shell.CurrentPage))
		{
			FocusCurrentPage();
		}
		else if (e.PropertyName == nameof(Shell.FlyoutIsPresented))
		{
			// Only the transient overlay owns focus. A docked pane is persistent
			// chrome and must not yank focus whenever it pins or unpins. The close
			// transition itself already reads FlyoutIsPresented=false, so overlay
			// mode — not IsFlyoutOverlayOpen — is the gate (#3923).
			if (_shell.IsNavPaneLocked)
			{
				return;
			}

			if (_shell.FlyoutIsPresented)
			{
				_shell.Dispatcher.Dispatch(() => _ = FocusFirstFlyoutRowAsync());
			}
			else
			{
				_shell.Dispatcher.Dispatch(FocusTitleBarNavigation);
			}
		}
	}

	private async Task FocusFirstFlyoutRowAsync()
	{
		// The managed FlyoutIsPresented edge lands before WinUI has realized the
		// overlay row handlers. Focus has to follow that materialization; one
		// fire-and-forget attempt otherwise leaves keyboard focus on the title bar.
		for (var attempt = 0; attempt < 10 && _shell.FlyoutIsPresented; attempt++)
		{
			var row = _shell.GetVisualTreeDescendants()
				.OfType<Controls.FlyoutMenuRow>()
				.FirstOrDefault(row => row is { IsVisible: true, IsEnabled: true });
			if (row?.Handler?.PlatformView is Microsoft.UI.Xaml.Controls.Control control
				? control.Focus(FocusState.Keyboard)
				: row?.Focus() == true)
			{
				return;
			}
			await Task.Delay(50);
		}
	}

	private void FocusTitleBarNavigation()
	{
		if (_titleBarNavigationButton?.Handler?.PlatformView is Microsoft.UI.Xaml.Controls.Control control)
		{
			control.Focus(FocusState.Keyboard);
		}
		else
		{
			_titleBarNavigationButton?.Focus();
		}
	}

	private void FocusCurrentPage()
	{
		if (_shell.CurrentPage is not { } page)
		{
			return;
		}

		page.Dispatcher.Dispatch(() => FocusPageInitialElement(page));
		if (_focusHookedPages.Add(page))
		{
			page.HandlerChanged += OnPageHandlerChanged;
			page.Unloaded += OnPageUnloaded;
		}
	}

	/// <summary>
	/// Initial focus after navigation: pages implementing
	/// <see cref="IWindowsDesktopSurface"/> pick their own entry point.
	/// Other pages use their shared navigation control in Home navigation or the
	/// title-bar navigation button when the pane is enabled (#2766).
	/// </summary>
	private void FocusPageInitialElement(Page page)
	{
		// Navigation focus is dispatched behind content realization. A user or
		// assistive focus client can legitimately choose a target inside the page
		// before that queued hand-off runs; claiming focus then would yank it back
		// to the chrome. Only fill an unclaimed/outside focus position.
		if (ReaderChromeFocus.HasKeyboardFocus(page))
		{
			return;
		}

		if (page is IWindowsDesktopSurface surface && surface.FocusInitialElement())
		{
			return;
		}

		if (Config.HomeUxPreview.Enabled)
		{
			Controls.SharedTopBar.FocusNavigationButton(page);
		}
		else
		{
			FocusTitleBarNavigation();
		}
	}

	private void OnPageHandlerChanged(object? sender, EventArgs e)
	{
		if (sender is Page page)
		{
			page.Dispatcher.Dispatch(() => FocusPageInitialElement(page));
		}
	}

	/// <summary>
	/// A popped page unloads and leaves the hooked set — the strong
	/// reference plus the HandlerChanged subscription would otherwise keep
	/// every visited reader page alive for the window's lifetime. A page
	/// that becomes current again is re-hooked by FocusCurrentPage.
	/// </summary>
	private void OnPageUnloaded(object? sender, EventArgs e)
	{
		if (sender is Page page && _focusHookedPages.Remove(page))
		{
			page.HandlerChanged -= OnPageHandlerChanged;
			page.Unloaded -= OnPageUnloaded;
		}
	}

	#endregion
}
