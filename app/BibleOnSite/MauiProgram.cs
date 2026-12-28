using Microsoft.Extensions.Logging;
using CommunityToolkit.Maui;
using Microsoft.Maui.LifecycleEvents;
using BibleOnSite.Helpers;
using BibleOnSite.Services;
using BibleOnSite.ViewModels;
using BibleOnSite.Controls;
using BibleOnSite.Handlers;
#if (ANDROID || IOS) && !DISABLE_PUSH
using Plugin.LocalNotification;
using Plugin.LocalNotification.Core.Models.AndroidOption;
#endif
#if IOS && (!DISABLE_ANALYTICS || !DISABLE_PUSH || FIREBASE_EMULATOR)
using Plugin.Firebase.Core.Platforms.iOS;
#endif
#if IOS && !DISABLE_ANALYTICS
using Plugin.Firebase.Analytics;
#endif

// Force rebuild for font resource loading
namespace BibleOnSite;

public static class MauiProgram
{
    /// <summary>
    /// Indicates whether Firebase was successfully initialized on iOS.
    /// Always false on non-iOS platforms (Android auto-inits, others don't use Firebase).
    /// When false on iOS, analytics calls are skipped to avoid repeated exceptions.
    /// </summary>
    internal static bool IsFirebaseInitialized { get; private set; }

    public static MauiApp CreateMauiApp()
    {
        // A managed exception that reaches a native boundary is a SIGABRT and
        // the .ips report strips its stack — log every fatal channel to the
        // device console before the runtime kills the process.
        AppDomain.CurrentDomain.UnhandledException += (_, e) =>
            Console.Error.WriteLine($"Unhandled exception (terminating={e.IsTerminating}): {e.ExceptionObject}");
        TaskScheduler.UnobservedTaskException += (_, e) =>
        {
            Console.Error.WriteLine($"Unobserved task exception: {e.Exception}");
            e.SetObserved();
        };
#if IOS || MACCATALYST
        ObjCRuntime.Runtime.MarshalManagedException += (_, e) =>
            Console.Error.WriteLine($"Managed exception escaping to native ({e.ExceptionMode}): {e.Exception}");
#endif

        var builder = MauiApp.CreateBuilder();
#pragma warning disable CA1416 // MediaElement requires Android 26+; harmless on older devices
        builder
            .UseMauiApp<App>()
            .UseMauiCommunityToolkit()
            .UseMauiCommunityToolkitMediaElement(false)
#if (ANDROID || IOS) && !DISABLE_PUSH
            .UseLocalNotification(config =>
            {
                config.AddAndroid(android => android.AddChannel(new AndroidNotificationChannelRequest
                {
                    Id = Services.PluginLocalDailyPerekScheduler.ChannelId,
                    Name = "הפרק היומי",
                    Description = "תזכורת יומית לפרק הלימוד",
                    Importance = AndroidImportance.Default,
                }));
#if IOS
                config.AddiOS(ios => ios.SetCustomUserNotificationCenterDelegate(
                    new Services.CompositeNotificationCenterDelegate()));
#endif
            })
#endif
#pragma warning restore CA1416
            .ConfigureFonts(fonts =>
            {
                // Al Heperek is the brand face and — since v0.9.5 covers the
                // whole Hebrew mark block — the native pasuk face (#3685).
                fonts.AddFont("AlHeperekUI-Regular.ttf", ScriptureFonts.Family);
                fonts.AddFont("AlHeperekUI-SemiBold.ttf", "AlHeperekSemibold");
                fonts.AddFont("AlHeperekUI-Bold.ttf", "AlHeperekBold");
                fonts.AddFont("FluentSystemIcons-Regular.ttf", "FluentIcons");
                // The previous pasuk face stays registered as the bundled
                // taamim alternative — packaged offline via MauiFont
                // (Resources\Fonts\*.ttf glob), license beside the file.
                fonts.AddFont("TaameyD-Regular.ttf", ScriptureFonts.TaameyDFamily);
            })
            .ConfigureMauiHandlers(handlers =>
            {
                handlers.AddHandler<HtmlView, HtmlViewHandler>();
                handlers.AddHandler<PasukTextLabel, PasukTextLabelHandler>();
#if WINDOWS
                // Native Button host gives flyout rows keyboard focus,
                // Enter/Space activation and hover/focus visuals (#2766).
                handlers.AddHandler<FlyoutMenuRow, FlyoutMenuRowHandler>();
                // Every gesture-only tappable row/card/chip/link gets the
                // same Button host: tab stop + Enter/Space + UIA Invoke (#3252).
                handlers.AddHandler<TappableView, TappableViewHandler>();
                // Picker columns stay on the legacy Windows CollectionView
                // handler until the Items2 queued-focus fail-fast
                // (dotnet/maui#40773) reaches a shipped service release.
                handlers.AddHandler<PickerCollectionView, Microsoft.Maui.Controls.Handlers.Items.CollectionViewHandler>();
                // The draggable exit-fullscreen circle gets the same
                // treatment: tab stop + Enter/Space + UIA button role (#2766).
                handlers.AddHandler<ReaderExitFullscreenButton, ReaderExitFullscreenButtonHandler>();
#endif
#if IOS || MACCATALYST
                handlers.AddHandler<ReaderCellBorder, ReaderCellBorderHandler>();
				// Keep the Items2 handlers (.NET 10 default) but pin every native
				// cell's managed peer: Items2 cells are only weakly anchored, and a
				// covered page's retained cells crash the app with MissingCtor when
				// a later layout pass marshals them back (#2433).
				handlers.AddHandler<CollectionView, RetainedCellCollectionViewHandler>();
				handlers.AddHandler<CarouselView, RetainedCellCarouselViewHandler>();
#endif
            });

#if WINDOWS
        // Readable Narrator names for every CollectionView row (#2766). .NET 11
        // defaults Windows CollectionView to the Items2 handler whose platform
        // view is a WinUI ItemsView; CarouselView (and CollectionView with the
        // handler-2 feature switch off) still hosts a ListViewBase.
        Microsoft.Maui.Controls.Handlers.Items2.CollectionViewHandler2.Mapper.AppendToMapping("ItemAutomationNames", (handler, _) =>
        {
            if (handler.PlatformView is Microsoft.UI.Xaml.Controls.ItemsView itemsView)
            {
                ListItemAutomationNames.Attach(itemsView);
            }
        });
        Microsoft.Maui.Controls.Handlers.Items.CollectionViewHandler.Mapper.AppendToMapping("ItemAutomationNames", (handler, _) =>
        {
            if (handler.PlatformView is Microsoft.UI.Xaml.Controls.ListViewBase list)
            {
                ListItemAutomationNames.Attach(list);
            }
        });
        Microsoft.Maui.Controls.Handlers.Items.CarouselViewHandler.Mapper.AppendToMapping("ItemAutomationNames", (handler, _) =>
        {
            if (handler.PlatformView is Microsoft.UI.Xaml.Controls.ListViewBase list)
            {
                ListItemAutomationNames.Attach(list);
            }
        });

        // Windows text scaling is for readable text, not vector glyphs held in
        // a font. WinUI otherwise enlarges every Fluent icon with the user's
        // text preference and breaks the fixed hit-target chrome (#4328).
        Microsoft.Maui.Handlers.LabelHandler.Mapper.AppendToMapping(nameof(ITextStyle.Font), static (handler, label) =>
        {
            if (label is Label { FontFamily: "FluentIcons" })
            {
                handler.PlatformView.IsTextScaleFactorEnabled = false;
            }
        });
        Microsoft.Maui.Handlers.ButtonHandler.Mapper.AppendToMapping(nameof(ITextStyle.Font), static (handler, button) =>
        {
            if (button is Button { FontFamily: "FluentIcons" })
            {
                handler.PlatformView.IsTextScaleFactorEnabled = false;
            }
        });
#endif
#if ANDROID
        // MAUI 11 workaround (dotnet/maui#13185 resurfacing): ScrollViewHandler's
        // new InsertInsetView AddViews the content's platform view, which crashes
        // with "child already has a parent" when the view is still attached to a
        // discarded handler tree — the Shell flyout re-render hits exactly that
        // (its templated ScrollView subtree keeps a stale handler). Detach the
        // stale native content before the framework's Content mapper runs.
        Microsoft.Maui.Handlers.ScrollViewHandler.Mapper.PrependToMapping("Content", (handler, scrollView) =>
        {
            if (scrollView?.PresentedContent?.Handler?.PlatformView is Android.Views.View nativeContent &&
                nativeContent.Parent is Android.Views.ViewGroup staleParent)
            {
                staleParent.RemoveView(nativeContent);
            }
        });

        // Increase CarouselView's internal RecyclerView cache so pre-rendered views
        // aren't evicted after ~2 swipes. This eliminates the ~250ms lag when visiting
        // a perek for the first time.
        Microsoft.Maui.Controls.Handlers.Items.CarouselViewHandler.Mapper.AppendToMapping("LargerViewCache", (handler, _) =>
        {
            if (handler.PlatformView is AndroidX.RecyclerView.Widget.RecyclerView recyclerView)
            {
                // Keep up to 10 off-screen views in cache (default is ~2)
                recyclerView.SetItemViewCacheSize(10);
                // Also increase the recycled view pool so evicted views are reused faster
                recyclerView.GetRecycledViewPool()?.SetMaxRecycledViews(0, 10);
            }
        });

#endif

#if IOS || MACCATALYST
		// Lock the CarouselView's scroll direction so that a primarily vertical gesture
		// (scrolling through pasukim) doesn't accidentally trigger a horizontal perek
		// switch. Once iOS determines the dominant scroll axis, movement on the other
		// axis is suppressed for that gesture — matching the legacy Flutter app's
		// PageView + ListView gesture-arena behavior.
		Microsoft.Maui.Controls.Handlers.Items2.CarouselViewHandler2.Mapper.AppendToMapping("SwipeSensitivity", (handler, _) =>
		{
			var collectionView = FindDescendant<UIKit.UICollectionView>(handler.PlatformView);
			Helpers.DebugLog.Write($"[EdgePan] carousel mapper platformView={handler.PlatformView?.GetType().Name ?? "null"} collectionView={collectionView?.GetType().Name ?? "null"}");
			if (collectionView is null)
			{
				return;
			}
			collectionView.DirectionalLockEnabled = true;
			// The carousel's horizontal paging pan competes with the Shell
			// flyout's right-edge recognizer over the same touches and usually
			// wins, leaving the RTL drawer gesture dead on perek pages (#1306).
			// Give the drawer gesture priority so a swipe starting at the
			// right screen edge opens the drawer instead of switching perek.
			collectionView.PanGestureRecognizer.RequireGestureRecognizerToFail(AppShell.SharedFlyoutEdgePan);
			Helpers.DebugLog.Write("[EdgePan] carousel pan wired");
		});
#endif

        // Initialize Firebase on iOS from GoogleService-Info.plist (the iOS equivalent of google-services.json).
        // Android auto-inits from google-services.json at build time, but iOS requires an explicit init call.
        // Without this, CrossFirebaseAnalytics.Current silently fails on iOS.
        // Note: Plugin.Firebase 4.0.0 does NOT support MacCatalyst — only iOS and Android.
        //
        // #2120: DISABLE_ANALYTICS builds (Debug/e2e) skip Firebase entirely —
        // with no init call the SDK never configures, so no automatic or manual
        // event can be emitted, queued or flushed on iOS. #1097: the same init
        // also configures the Messaging SDK, so it additionally runs whenever
        // push is enabled (-p:DisablePush=false) even on a DISABLE_ANALYTICS
        // build; the plist flag still keeps analytics collection off there.
        // If initialization raises a managed exception, leave analytics disabled.
        // Native crashes require a device crash report and cannot be caught here.
        builder.ConfigureLifecycleEvents(events =>
        {
#if ANDROID && !DISABLE_PUSH
            // Returning from system notification settings is the permission-change
            // reconciliation point (#3937). TimeZoneInfo cache refresh is cheap and
            // the services themselves no-op unless their stored opt-ins need work.
            events.AddAndroid(android => android.OnResume(activity =>
            {
                TimeZoneInfo.ClearCachedData();
                _ = PushNotificationService.Instance.ApplyEnabledPreferenceAsync(CancellationToken.None);
                _ = DailyPerekReminderService.Instance.ApplyEnabledPreferenceAsync(CancellationToken.None);
            }));
#endif
#if IOS || MACCATALYST
            // Managed asset-pack downloads resume in the background; the download
            // delegate must be installed before the system replays their callbacks.
            events.AddiOS(iOS => iOS.WillFinishLaunching((_, __) =>
            {
                PadDeliveryService.ConfigureBackgroundAssets();
                return true;
            }));
#endif
#if IOS && !DISABLE_PUSH
            events.AddiOS(iOS => iOS.OnActivated(application =>
            {
                _ = application;
                TimeZoneInfo.ClearCachedData();
                _ = PushNotificationService.Instance.ApplyEnabledPreferenceAsync(CancellationToken.None);
                _ = DailyPerekReminderService.Instance.ApplyEnabledPreferenceAsync(CancellationToken.None);
            }));
#endif
#if IOS && (!DISABLE_ANALYTICS || !DISABLE_PUSH || FIREBASE_EMULATOR)
			// FIREBASE_EMULATOR (#3185): the Auth/Firestore SDKs need the same
			// CrossFirebase.Initialize before UseEmulator can redirect them to
			// the local suite. Analytics collection stays off — neither the
			// manifest flag nor this block's analytics path is enabled.
			events.AddiOS(iOS => iOS.WillFinishLaunching((_, __) =>
			{
				try
				{
					CrossFirebase.Initialize();
					IsFirebaseInitialized = true;
#if !DISABLE_ANALYTICS
					// Info.plist keeps collection off so nothing can emit before
					// this point; e2e-marked processes keep it off so automatic
					// and custom suite events never reach the production
					// property, and the explicit value also overrides a flag a
					// previous non-suite install persisted on this device.
					var analyticsCollectionEnabled = !SearchIndexService.IsE2eMarkedProcess();
					CrossFirebaseAnalytics.Current.IsAnalyticsCollectionEnabled = analyticsCollectionEnabled;
					Console.WriteLine($"[Analytics] collection enabled={analyticsCollectionEnabled}");
#endif
#if !DISABLE_PUSH
					// Cloud Messaging delegate wiring — queued notification taps
					// replay once the service subscribes. The APNs device-token
					// request is deferred to the opt-in flow.
					Services.IosPushPlatformClient.PlatformInitialize();
#endif
				}
				#pragma warning disable S2221 // Deliberate failure boundary: Firebase init failure disables analytics/push, not the app
				catch (Exception ex) //NOSONAR — Firebase init failure disables analytics/push, not the app.
				{
				    #pragma warning restore S2221
					System.Diagnostics.Debug.WriteLine($"[Firebase] Initialization failed (analytics disabled): {ex.Message}");
					Console.Error.WriteLine($"[Firebase] Initialization failed (analytics disabled): {ex.Message}");
				}
				return false;
			}));
#endif
        });

        // Initialize PreferencesService with MAUI storage wrapped in the
        // sync-stamping decorator so every preference write carries the
        // timestamp cloud merge needs (#1095). E2E instances opt into an
        // isolated in-memory backing store so bookmark/appearance mutations
        // cannot leak into the developer's app state or between fixtures.
        IPreferencesStorage backingStorage = Environment.GetEnvironmentVariable("BIBLE_E2E_ISOLATED_PREFERENCES") == "1"
            ? new InMemoryPreferencesStorage()
            : new MauiPreferencesStorage();
        var preferencesStorage = new SyncStampingPreferencesStorage(backingStorage);
        PreferencesService.Initialize(
            preferencesStorage,
            backingStorage is InMemoryPreferencesStorage
                ? null
                : Path.Join(FileSystem.AppDataDirectory, "bookmarked-perek-names.json"));
        PreferencesSyncService.Initialize(
            preferencesStorage,
            PreferencesService.Instance,
#if ANDROID || IOS
            new FirestorePreferencesStore(),
            FirebaseUserIdentity.Instance
#else
            // Windows/MacCatalyst and every build without Firebase stay
            // local-only: the anonymous fallback the issue requires.
            NullPreferencesCloudStore.Instance,
            AnonymousUserIdentity.Instance
#endif
        );

        // Register services
        builder.Services.AddSingleton<IPadDeliveryService>(_ => PadDeliveryService.Instance);
        builder.Services.AddSingleton(_ => PreferencesService.Instance);
        builder.Services.AddSingleton(_ => StarterService.Instance);
        builder.Services.AddSingleton<IAnalyticsService, AnalyticsService>();

        // Register ViewModels
        builder.Services.AddTransient<PerekViewModel>();
        builder.Services.AddTransient<PreferencesViewModel>();

#if DEBUG
        builder.Logging.AddDebug();
#endif

        return builder.Build();
    }

#if IOS || MACCATALYST
	private static T? FindDescendant<T>(UIKit.UIView? root) where T : UIKit.UIView
	{
		if (root is T match)
		{
			return match;
		}
		foreach (var child in root?.Subviews ?? [])
		{
			var found = FindDescendant<T>(child);
			if (found is not null)
			{
				return found;
			}
		}
		return null;
	}
#endif
}
