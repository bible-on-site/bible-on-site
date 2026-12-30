using BibleOnSite.Config;
using BibleOnSite.Helpers;
using BibleOnSite.Pages;
using BibleOnSite.Services;

#if IOS || MACCATALYST
using UIKit;
#endif

namespace BibleOnSite;

public partial class AppShell : Shell, Helpers.IAdaptiveNavPane
{
	public AppShell()
	{
		InitializeComponent();

#if WINDOWS
		// The first pane decision commonly precedes the native NavigationView.
		// HandlerChanged is the one-shot point that replays it; SyncPlatformPane
		// then waits for Loaded without requeueing itself on the dispatcher.
		HandlerChanged += (_, _) => SyncPlatformPane();
#endif

#if IOS || MACCATALYST
		// On iOS/MacCatalyst, Shell flyout is always presented from the left. Force RTL on the native
		// root so the flyout opens from the right and is triggered by a right-edge swipe (like Android).
		HandlerChanged += OnShellHandlerChanged;

		// The flyout's scrollable content is laid out beneath FlyoutHeader on iOS
		// (the header height is applied as a scroll inset that can fail to apply,
		// leaving the first menu rows permanently hidden under the opaque header).
		// The logo is rendered inside the scrolling content instead.
		FlyoutHeader = null;
#endif

		// Register routes for pages that are navigated to with parameters —
		// the same AppRoutes constants the flyout destination map resolves
		// (#2766), so registration and selection can never drift apart.
		Routing.RegisterRoute(AppRoutes.Articles, typeof(ArticlesPage));
		Routing.RegisterRoute(AppRoutes.Authors, typeof(AuthorsPage));
		Routing.RegisterRoute(AppRoutes.ArticleDetail, typeof(ArticleDetailPage));
		Routing.RegisterRoute(AppRoutes.Contact, typeof(ContactPage));
		Routing.RegisterRoute(AppRoutes.DailyBulletin, typeof(DailyBulletinPage));
		Routing.RegisterRoute(AppRoutes.Donations, typeof(DonationsPage));
		Routing.RegisterRoute(AppRoutes.Terms, typeof(TosPage));
		Routing.RegisterRoute(AppRoutes.Preferences, typeof(PreferencesPage));
		Routing.RegisterRoute(AppRoutes.Tanahpedia, typeof(TanahpediaPage));
		Routing.RegisterRoute(AppRoutes.TanahpediaCategory, typeof(TanahpediaEntityTypePage));
		Routing.RegisterRoute(AppRoutes.TanahpediaEntryRoute, typeof(TanahpediaEntryPage));
		Routing.RegisterRoute(AppRoutes.RecitationPreferences, typeof(RecitationPreferencesPage));
		Routing.RegisterRoute(AppRoutes.DisplayPreferences, typeof(DisplayPreferencesPage));
		Routing.RegisterRoute(AppRoutes.PerekPreferences, typeof(PerekPreferencesPage));
		Routing.RegisterRoute(AppRoutes.Bookmarks, typeof(BookmarksPage));
		Routing.RegisterRoute(AppRoutes.ExtensionPacks, typeof(ExtensionPacksPage));
		Routing.RegisterRoute(AppRoutes.SoundPreferences, typeof(SoundPreferencesPage));
		Routing.RegisterRoute(AppRoutes.SupportPreferences, typeof(SupportPreferencesPage));
		Routing.RegisterRoute(AppRoutes.ParashaList, typeof(ParashaListPage));
		Routing.RegisterRoute(AppRoutes.Parasha, typeof(ParashaPage));
		Routing.RegisterRoute(AppRoutes.LearningCalendar, typeof(LearningCalendarPage));
		Routing.RegisterRoute(AppRoutes.CalendarReader, typeof(PerekPage));
		Routing.RegisterRoute(AppRoutes.SearchReader, typeof(PerekPage));
		Routing.RegisterRoute(AppRoutes.Masora, typeof(MasoraPage));
		Routing.RegisterRoute(AppRoutes.Moadim, typeof(MoadimListPage));
		Routing.RegisterRoute(AppRoutes.Moed, typeof(MoedPage));
		if (HomeUxPreview.Enabled)
		{
			Routing.RegisterRoute(nameof(HomeSearchPage), typeof(HomeSearchPage));
			FlyoutBehavior = FlyoutBehavior.Disabled;
			ConfigureHomeUxLinks();
		}

		// One styled presenter for every blocking dialog — alerts, confirmations
		// and the exit/stay prompt — so colors, order, radius and typography
		// cannot drift between call sites (#2630). The exit dialog keeps its
		// theme-blue "stay" and red "exit" text via the shared roles (#2460).
		AppDialogs.UsePresenter(Controls.AppDialogPopup.ShowAsync);

		Navigating += OnShellNavigating;
		Navigated += OnNavigated;

		// Re-apply the Back/Up visibility policy to the open page when the
		// Android override changes, not only to pages navigated to later (#2467).
		WeakPreferencesSubscription.Subscribe(this, PreferencesService.Instance,
			static shell => shell.ApplyBackChrome());

		// The flyout's selected-destination marker tracks the current page
		// (#2766). PropertyChanged — not Navigated — also covers the startup
		// content swap, which never raises a navigation.
		PropertyChanged += OnShellPropertyChanged;
	}

	private void OnShellPropertyChanged(object? sender, System.ComponentModel.PropertyChangedEventArgs e)
	{
		if (e.PropertyName == nameof(CurrentPage))
		{
			UpdateSelectedDestination();
		}
		else if (e.PropertyName == nameof(FlyoutIsPresented) &&
			_navPane.Locked && !_navPane.PanePinned && FlyoutIsPresented)
		{
			// The platform's locked pane materializes open and can sync
			// FlyoutIsPresented back to true; while the user left it
			// collapsed, the pane stays collapsed (#2766).
			FlyoutIsPresented = false;
		}
	}

	private void UpdateSelectedDestination() =>
		ViewModels.FlyoutMenuState.Instance.CurrentDestination =
			ViewModels.FlyoutMenuState.DestinationForLocation(CurrentState.Location.OriginalString);

	#region Adaptive navigation pane (#2766)

	/// <summary>Preference storing the desktop nav pane's collapse choice.</summary>
	private const string NavPanePinnedPreferenceKey = "BibleOnSite.WindowsNavPanePinned";

	/// <summary>
	/// Locked/pinned state for the adaptive navigation pane. <c>Locked</c>
	/// stays false on touch platforms and on narrow Windows windows — only
	/// <see cref="ApplyNavPaneWidth"/> (driven by the Windows chrome layer)
	/// ever sets it. <c>PanePinned</c> is the user's collapse choice,
	/// persisted on Windows.
	/// </summary>
	private DesktopNavPaneState _navPane = new() { Locked = false, PanePinned = true };
	private bool _navPanePinnedLoaded;

	/// <summary>The flyout is pinned open beside the content (wide Windows windows).</summary>
	internal bool IsNavPaneLocked => _navPane.Locked;

	/// <summary>
	/// The flyout is showing as a transient overlay that Back/Esc must peel.
	/// A locked pane is persistent chrome — it never blocks Back like an
	/// open drawer does.
	/// </summary>
	internal bool IsFlyoutOverlayOpen => !_navPane.Locked && FlyoutIsPresented;

	/// <summary>
	/// Windows-only entry point from the desktop window chrome layer on
	/// window size changes: pins the flyout into a nav pane above the
	/// breakpoint and releases it below, preserving the collapse choice and
	/// never popping an overlay on a narrow transition.
	/// </summary>
	internal void ApplyNavPaneWidth(double contentWidth, double paneWidth)
	{
		LoadNavPanePinned();
		var (state, presented) = DesktopNavPlan.ForWidth(_navPane, FlyoutIsPresented, contentWidth, paneWidth);
		ApplyNavPane(state, presented);
	}

	/// <summary>
	/// The hamburger: collapses/expands the pinned pane when locked, opens
	/// the overlay otherwise. Touch behavior is unchanged — the button is
	/// unreachable while the overlay covers it, so a press still always opens.
	/// </summary>
	public void ToggleNavPane()
	{
		if (IsCurrentPageNavHidden())
		{
			return;
		}
		LoadNavPanePinned();
		var (state, presented) = DesktopNavPlan.Toggle(_navPane, FlyoutIsPresented);
		ApplyNavPane(state, presented);
	}

	private bool IsCurrentPageNavHidden() =>
		CurrentPage is { } page && GetFlyoutBehavior(page) == FlyoutBehavior.Disabled;

	/// <summary>
	/// A flyout destination was activated: close the overlay so it does not
	/// cover the new page. A pinned pane stays — it is the rail showing
	/// where the user landed.
	/// </summary>
	internal void CloseFlyoutOverlay() =>
		FlyoutIsPresented = DesktopNavPlan.PresentedAfterDestination(_navPane, FlyoutIsPresented);

	/// <summary>
	/// Re-asserts the pinned pane after a page-level
	/// <see cref="Shell.FlyoutBehaviorProperty"/> override is cleared — the
	/// platform closes the pane for the Disabled override and nothing
	/// restores it on its own.
	/// </summary>
	internal void RestoreNavPaneVisibility()
	{
		if (_navPane.Locked)
		{
			FlyoutIsPresented = _navPane.PanePinned;
		}
	}

	/// <summary>
	/// The readers pin the drawer shut while a selection/search surface is
	/// up; on exit the page returns to the ambient (adaptive) behavior —
	/// <see cref="FlyoutBehavior"/> on the Shell — instead of forcing Flyout,
	/// so a wide window's locked pane comes back.
	/// </summary>
	internal void SetPageNavHidden(Page page, bool hidden)
	{
		if (hidden)
		{
			SetFlyoutBehavior(page, FlyoutBehavior.Disabled);
		}
		else
		{
			page.ClearValue(FlyoutBehaviorProperty);
			RestoreNavPaneVisibility();
		}
#if WINDOWS
		SyncPlatformPane();
#endif
	}

	private void ApplyNavPane(DesktopNavPaneState state, bool presented)
	{
		if (HomeUxPreview.Enabled)
		{
			FlyoutBehavior = FlyoutBehavior.Disabled;
			FlyoutIsPresented = false;
			return;
		}
		var pinChanged = state.PanePinned != _navPane.PanePinned;
		_navPane = state;
		FlyoutBehavior = state.Locked ? FlyoutBehavior.Locked : FlyoutBehavior.Flyout;
		FlyoutIsPresented = presented;
#if WINDOWS
		SyncPlatformPane();
#endif
		if (pinChanged)
		{
			PersistNavPanePinned();
		}
	}

#if WINDOWS
	private Microsoft.UI.Xaml.Controls.NavigationView? _platformPaneSyncWaiting;

	/// <summary>
	/// MAUI propagates FlyoutIsPresented onto the native NavigationView only
	/// while the control reports loaded, and nothing replays a missed sync —
	/// in minimal (overlay) mode the managed property then reverts without
	/// the pane ever appearing (#3923). The Shell owns the platform view, so
	/// the pane state is re-asserted once the native control finishes loading.
	/// A dispatcher self-requeue here repeats for every resize before Loaded
	/// and can starve the startup layout pass; the one-shot Loaded hook lands
	/// exactly when the missing replay becomes possible.
	/// </summary>
	private void SyncPlatformPane()
	{
		if (Handler?.PlatformView is not Microsoft.UI.Xaml.Controls.NavigationView nav)
		{
			ClearPlatformPaneSyncWait();
			return;
		}
		if (!nav.IsLoaded)
		{
			if (!ReferenceEquals(_platformPaneSyncWaiting, nav))
			{
				ClearPlatformPaneSyncWait();
				_platformPaneSyncWaiting = nav;
				nav.Loaded += OnPlatformPaneSyncLoaded;
			}
			return;
		}

		ClearPlatformPaneSyncWait();
		var nativePresented = FlyoutIsPresented && !IsCurrentPageNavHidden();
		if (nav.IsPaneOpen != nativePresented)
		{
			nav.IsPaneOpen = nativePresented;
		}
	}

	private void OnPlatformPaneSyncLoaded(object sender, Microsoft.UI.Xaml.RoutedEventArgs e)
	{
		if (sender is Microsoft.UI.Xaml.Controls.NavigationView nav)
		{
			nav.Loaded -= OnPlatformPaneSyncLoaded;
			if (ReferenceEquals(_platformPaneSyncWaiting, nav))
			{
				_platformPaneSyncWaiting = null;
			}
		}
		SyncPlatformPane();
	}

	private void ClearPlatformPaneSyncWait()
	{
		if (_platformPaneSyncWaiting is { } waiting)
		{
			waiting.Loaded -= OnPlatformPaneSyncLoaded;
			_platformPaneSyncWaiting = null;
		}
	}

#endif

	private void LoadNavPanePinned()
	{
		if (_navPanePinnedLoaded || !OperatingSystem.IsWindows())
		{
			return;
		}

		_navPanePinnedLoaded = true;
		_navPane = _navPane with { PanePinned = Preferences.Default.Get(NavPanePinnedPreferenceKey, true) };
	}

	private void PersistNavPanePinned()
	{
		if (OperatingSystem.IsWindows())
		{
			Preferences.Default.Set(NavPanePinnedPreferenceKey, _navPane.PanePinned);
		}
	}

	#endregion

	private void ApplyBackChrome()
	{
		if (CurrentPage is ContentPage page)
		{
			BackChrome.Apply(page);
		}
	}

	/// <summary>
	/// The Navigating→Navigated window that owns Back presses. Back presses that
	/// land inside it are consumed rather than fed back into the base pipeline —
	/// a second pass can pop the page beneath the one already transitioning out
	/// and leave an empty surface after "stay" (#2460). Proposals that cannot
	/// change the location never report Navigated, so they must not arm the
	/// watch — the packs shortcut leaves a <c>PreferencesPage</c> entry on top
	/// and the flyout's העדפות entry targets that same location (#2926).
	/// </summary>
	private readonly NavigationSettleWatch _settleWatch = new();
	private readonly ShellScreenVisit _screenVisit = new();
	private bool _startupContentSwapPending;

	private void OnShellNavigating(object? sender, ShellNavigatingEventArgs e) =>
		_settleWatch.Begin(e.Current?.Location, e.Target?.Location, DateTimeOffset.UtcNow);

	internal void CompleteStartup()
	{
		if (ReaderContent.Content is PerekPage or HomePage)
		{
			return;
		}

		// Windows ignores a ShellContent.Content replacement while the initial
		// root navigation is still materializing: ShellSectionHandler drops the
		// change behind PendingNavigationTask and nothing replays it, leaving the
		// loading page composited even though the reader finishes loading (#3923).
		// Shell.Navigated is raised before that native pending navigation has
		// necessarily completed. IsLoaded is equally not enough by itself: MAUI
		// can publish it inside the same native Loaded notification whose final
		// NavigationFinished callback has not run yet. Queue the swap behind that
		// notification — when the page is already loaded as well as when the
		// signal arrives later — without timed polling.
		if (OperatingSystem.IsWindows() && (CurrentPage ?? ReaderContent.Content as Page) is { } startupPage)
		{
			if (!_startupContentSwapPending)
			{
				_startupContentSwapPending = true;
				if (startupPage.IsLoaded)
				{
					Dispatcher.Dispatch(SwapStartupContent);
				}
				else
				{
					startupPage.Loaded += OnStartupPageLoaded;
				}
			}
			return;
		}

		SwapStartupContent();
	}

	private void SwapStartupContent()
	{
		_startupContentSwapPending = false;
		if (ReaderContent.Content is PerekPage or HomePage)
		{
			return;
		}

		// Reuse the startup ShellContent instead of creating a second native root.
		// Clear the template first so MAUI replaces its cached loading page too.
		ContentPage destination = HomeUxPreview.Enabled ? new HomePage() : new PerekPage();
		ReaderContent.ContentTemplate = null;

		// The content swap never passes through OnNavigated, so the startup
		// page would otherwise keep the capsule's platform default until the
		// first navigation — the persisted Back preference must hold from the
		// first frame (#2467). Loaded waits for the swapped visual tree.
		destination.Loaded += (_, _) => BackChrome.Apply(destination);
		ReaderContent.Content = destination;
		ReportNavigationScreen(destination);
	}

	private void OnStartupPageLoaded(object? sender, EventArgs e)
	{
		if (sender is Page page)
		{
			page.Loaded -= OnStartupPageLoaded;
		}
		if (!_startupContentSwapPending)
		{
			return;
		}
		Dispatcher.Dispatch(SwapStartupContent);
	}

#if IOS || MACCATALYST
	private UIView? _flyoutEdgeView;

	/// <summary>
	/// MAUI's built-in Shell flyout gesture is bound to the left screen edge even
	/// under ForceRightToLeft — the drawer slides in from the right but only a
	/// left-edge swipe opens it. This recognizer opens the flyout on the RTL
	/// gesture (right edge toward left).
	/// One shared instance: the perek carousel's native pan is wired to yield to
	/// exactly this recognizer (MauiProgram), so recreating it would silently
	/// drop that priority and let carousel paging swallow the edge swipe again.
	/// </summary>
	internal static readonly UIPanGestureRecognizer SharedFlyoutEdgePan = CreateFlyoutEdgePan();

	/// <summary>
	/// The perek carousel's scroll pan can begin on the same edge swipe in the
	/// same touch-move pass; UIKit's default lets the first recognizer to begin
	/// force every other candidate to Failed without dispatching its action.
	/// An edge recognizer that cannot be prevented survives that race.
	/// </summary>
	private sealed class FlyoutEdgePanGestureRecognizer(Action<UIPanGestureRecognizer> action)
		: UIPanGestureRecognizer(action)
	{
		public override bool CanBePreventedByGestureRecognizer(UIGestureRecognizer other) => false;
	}

	private static UIPanGestureRecognizer CreateFlyoutEdgePan()
	{
		var pan = new FlyoutEdgePanGestureRecognizer(OnSharedFlyoutEdgePan);
		pan.ShouldReceiveTouch += OnFlyoutEdgePanShouldReceiveTouch;
		pan.ShouldBegin += OnFlyoutEdgePanShouldBegin;
		return pan;
	}

	private static bool OnFlyoutEdgePanShouldReceiveTouch(UIGestureRecognizer recognizer, UITouch touch)
	{
		if (recognizer.View is not UIView view || Current is not AppShell shell || shell.FlyoutIsPresented)
		{
			return false;
		}
		// Honor the selection-mode lock: when a pasuk is selected the page
		// sets FlyoutBehavior.Disabled and the drawer must stay closed.
		if (shell.CurrentPage is null ||
			GetFlyoutBehavior(shell.CurrentPage) != FlyoutBehavior.Flyout ||
			shell.Navigation.NavigationStack.Count > 1)
		{
			// Above the root, iOS owns this edge for standard history Back.
			// The reader's hamburger still opens the drawer after a search jump.
			return false;
		}
		// MAUI's own flyout pan only engages in the left 10% band; mirror it on
		// the right edge for the RTL drawer so ordinary carousel swipes keep paging.
		return touch.LocationInView(view).X >= view.Frame.Width * 0.9;
	}

	private static bool OnFlyoutEdgePanShouldBegin(UIGestureRecognizer recognizer)
	{
		if (recognizer is not UIPanGestureRecognizer pan || pan.View is null)
		{
			return false;
		}
		// Commit only to a clear leftward pull — a vertical drag at the right
		// edge must keep scrolling the page instead of opening the drawer.
		var translation = pan.TranslationInView(pan.View);
		return translation.X < 0 && Math.Abs(translation.X) > Math.Abs(translation.Y);
	}

	private static void OnSharedFlyoutEdgePan(UIPanGestureRecognizer pan)
	{
		if (Current is AppShell shell && !shell.FlyoutIsPresented)
		{
			shell.FlyoutIsPresented = true;
		}
	}

	private void OnShellHandlerChanged(object? sender, EventArgs e)
	{
		if (Handler?.PlatformView is UIView uiView)
		{
			uiView.SemanticContentAttribute = UISemanticContentAttribute.ForceRightToLeft;
			InstallRightEdgeFlyoutGesture(uiView);
		}
	}

	private void InstallRightEdgeFlyoutGesture(UIView uiView)
	{
		// The recognizer must live on the UIWindow — the only view guaranteed to
		// be an ancestor of every touch target. The shell renderer manages its
		// flyout/detail controllers in a subtree that can sit beside (not inside)
		// the handler's platform view, which left the edge gesture dead (#1306).
		var host = uiView.Window ?? FindKeyWindow() ?? uiView;
		if (_flyoutEdgeView is not null && !ReferenceEquals(_flyoutEdgeView, host))
		{
			_flyoutEdgeView.RemoveGestureRecognizer(SharedFlyoutEdgePan);
			_flyoutEdgeView = null;
		}
		if (_flyoutEdgeView is not null)
		{
			return;
		}

		host.AddGestureRecognizer(SharedFlyoutEdgePan);
		_flyoutEdgeView = host;
		DebugLog.Write($"[EdgePan] attached host={host.GetType().Name} frame={host.Frame} platformView={uiView.GetType().Name} inWindow={uiView.Window != null}");
	}

	private static UIWindow? FindKeyWindow()
	{
		var windows = UIApplication.SharedApplication.ConnectedScenes
			.OfType<UIWindowScene>()
			.SelectMany(scene => scene.Windows)
			.ToList();
		return windows.FirstOrDefault(window => window.IsKeyWindow) ?? windows.FirstOrDefault();
	}
#endif

	/// <summary>
	/// Shared Back ordering for every Shell surface:
	/// 1. A fullscreen media surface is released first (#2117) — a transient
	///    surface always owns Back before page navigation or app exit.
	/// 2. The page/navigation pipeline then decides (reader overlays, section
	///    stack pops, cancelled navigation).
	/// 3. When nothing consumed the press and it would leave the app, the
	///    single-Back exit confirmation runs first (#2118).
	/// On Android, MainActivity's always-enabled AppBackPressedCallback
	/// guarantees this method receives every press — MAUI's own callback is
	/// disabled whenever CanConsumeBackNavigation reports no in-app history.
	/// </summary>
	protected override bool OnBackButtonPressed()
	{
		if (MediaFullscreen.TryExit())
		{
			return true;
		}

		return BackExitPlan.Evaluate(_settleWatch.OwnsBack(DateTimeOffset.UtcNow), base.OnBackButtonPressed, IsFlyoutOverlayOpen,
			Navigation.NavigationStack.Count > 1, RootBackMayExitApp) switch
		{
			BackExitAction.Consume => true,
			BackExitAction.ConfirmExit => ExitConfirmation.Shared.Request(),
			_ => false,
		};
	}

	/// <summary>
	/// Whether an unhandled root Back press can leave the app. Android's system
	/// Back can; iOS/MacCatalyst have no root Back source — the only consult
	/// reaching <see cref="OnBackButtonPressed"/> at the root is UIKit's
	/// interactive-pop recognizer, which can stay enabled a beat after the
	/// stack already settled there. Deferring the stale probe lets the empty
	/// pop cancel instead of covering the page with the exit confirmation
	/// (#2701).
	/// </summary>
	private static bool RootBackMayExitApp => !OperatingSystem.IsIOS() && !OperatingSystem.IsMacCatalyst();

	private void OnNavigated(object? sender, ShellNavigatedEventArgs e)
	{
		ApplyBackChrome();
		_settleWatch.Complete();
		// Re-assert the highlight from the settled location — PropertyChanged
		// can fire before CurrentState.Location reflects the pushed page.
		UpdateSelectedDestination();
#if IOS || MACCATALYST
		GateIosInteractiveBack();
		// The pushed page's native controller can lag the Navigated event.
		Dispatcher.Dispatch(GateIosInteractiveBack);
#endif
		// Logical screen descriptors for GA (#2119, #3378): the route URI
		// embeds Shell container segments and query strings, and Firebase's
		// automatic tracking only saw MainActivity/renderer classes before it
		// was disabled in the manifests — the page's logical name, public
		// path (when shared), screen family and content parameters replace both.
		ReportNavigationScreen(CurrentPage);
	}

	private void ReportNavigationScreen(Page? page)
	{
		if (_screenVisit.ScreenFor(page) is { } screen)
		{
			AnalyticsScreens.Report(screen);
		}
	}

#if IOS || MACCATALYST
	/// <summary>
	/// UIKit keeps InteractivePopGestureRecognizer enabled at the navigation
	/// root even though nothing can pop, and screen-edge recognizers claim
	/// edge touches before the shared flyout pan — every root destination
	/// (calendar, Masora, Tanahpedia, ...) would lose the right-edge drawer
	/// swipe to a dead history gesture (#2432). Gate it on real history for
	/// every Shell page; the readers additionally wire carousel priority via
	/// <see cref="Helpers.ReaderPlatformChrome"/>.
	/// </summary>
	private void GateIosInteractiveBack()
	{
		if (CurrentPage is { } page &&
			(page.Handler as IPlatformViewHandler)?.ViewController?.NavigationController
				?.InteractivePopGestureRecognizer is { } back)
		{
			back.Enabled = page.Navigation.NavigationStack.Count > 1;
		}
	}
#endif

	/// <summary>
	/// Flyout navigation behind the shared failure boundary — a fault inside an
	/// <c>async void</c> tap handler otherwise rethrows unhandled on the main
	/// synchronization context.
	/// </summary>
	private static async Task GoToFlyoutAsync(string route)
	{
		try
		{
			await ShellAppNavigator.Instance.GoToAsync(route);
		}
		#pragma warning disable S2221 // Deliberate failure boundary: flyout navigation failure is log-only
		catch (Exception ex) //NOSONAR — flyout navigation failure is log-only.
		{
			#pragma warning restore S2221
			Console.Error.WriteLine($"Flyout navigation to {route} failed: {ex}");
		}
	}

	private async void OnAlHaperekTapped(object? sender, EventArgs e)
	{
		CloseFlyoutOverlay();
		await GoToFlyoutAsync(AppRoutes.FlyoutPage(AppRoutes.Perek, CurrentState.Location.OriginalString));
	}

	private async void OnTanahpediaTapped(object? sender, EventArgs e)
	{
		CloseFlyoutOverlay();
		await GoToFlyoutAsync(AppRoutes.FlyoutPage(AppRoutes.Tanahpedia, CurrentState.Location.OriginalString));
	}

	private async void OnLearningCalendarTapped(object? sender, EventArgs e)
	{
		CloseFlyoutOverlay();
		await GoToFlyoutAsync(AppRoutes.FlyoutPage(AppRoutes.LearningCalendar, CurrentState.Location.OriginalString));
	}

	private async void OnMasoraTapped(object? sender, EventArgs e)
	{
		CloseFlyoutOverlay();
		await GoToFlyoutAsync(AppRoutes.FlyoutPage(AppRoutes.Masora, CurrentState.Location.OriginalString));
	}

	private async void OnParashaTapped(object? sender, EventArgs e)
	{
		CloseFlyoutOverlay();
		await GoToFlyoutAsync(AppRoutes.FlyoutPage(AppRoutes.ParashaList, CurrentState.Location.OriginalString));
	}

	private async void OnMoadimTapped(object? sender, EventArgs e)
	{
		CloseFlyoutOverlay();
		await GoToFlyoutAsync(AppRoutes.FlyoutPage(AppRoutes.Moadim, CurrentState.Location.OriginalString));
	}

	private async void OnAuthorsTapped(object? sender, EventArgs e)
	{
		CloseFlyoutOverlay();
		await GoToFlyoutAsync(AppRoutes.FlyoutPage(AppRoutes.Authors, CurrentState.Location.OriginalString));
	}

	private async void OnDailyBulletinTapped(object? sender, EventArgs e)
	{
		CloseFlyoutOverlay();
		await GoToFlyoutAsync(AppRoutes.FlyoutPage(AppRoutes.DailyBulletin, CurrentState.Location.OriginalString));
	}

	private async void OnTermsTapped(object? sender, EventArgs e)
	{
		CloseFlyoutOverlay();
		await GoToFlyoutAsync(AppRoutes.FlyoutPage(AppRoutes.Terms, CurrentState.Location.OriginalString));
	}

	private async void OnPreferencesTapped(object? sender, EventArgs e)
	{
		CloseFlyoutOverlay();
		await GoToFlyoutAsync(AppRoutes.FlyoutPage(AppRoutes.Preferences, CurrentState.Location.OriginalString));
	}

	private async void OnContactTapped(object? sender, EventArgs e)
	{
		CloseFlyoutOverlay();
		await GoToFlyoutAsync(AppRoutes.FlyoutPage(AppRoutes.Contact, CurrentState.Location.OriginalString));
	}

	private async void OnDonationsTapped(object? sender, EventArgs e)
	{
		CloseFlyoutOverlay();
		await GoToFlyoutAsync(AppRoutes.FlyoutPage(AppRoutes.Donations, CurrentState.Location.OriginalString));
	}
}
