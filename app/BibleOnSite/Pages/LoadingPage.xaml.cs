using BibleOnSite.Config;
using BibleOnSite.Helpers;
using BibleOnSite.Services;

namespace BibleOnSite.Pages;

/// <summary>
/// Loading page shown only while the bundled local reader data is prepared.
/// API-backed snapshots refresh off the startup path.
/// </summary>
public partial class LoadingPage : ContentPage, IAnalyticsScreenName
{
    private bool _isLoading;

    /// <summary>Transient bootstrap screen — never a reportable GA screen.</summary>
    public AnalyticsScreen? AnalyticsScreen => null;

    public LoadingPage()
    {
        InitializeComponent();
    }

    protected override async void OnAppearing()
    {
        base.OnAppearing();

        if (_isLoading)
        {
            return;
        }

        _isLoading = true;

        Task? perekLoad = null;
        try
        {
            // The perek catalog load is pure local work (packaged-DB refresh +
            // SQLite reads) with no dependency on config or the network — start
            // it first so it overlaps the steps below instead of queuing behind.
            perekLoad = PerekDataService.Instance.LoadAsync();

            // Initialize config (loads API URL override from build config). Must
            // finish before StarterService resolves GetApiUrl() for its client.
            await AppConfig.Instance.InitializeAsync();
            Console.WriteLine($"API URL: {AppConfig.Instance.GetApiUrl()}");

            // Load preferences (font, last perek, perek-to-load) so PerekPage can use them
            PreferencesService.Instance.Load();

            // Cloud preference sync (#1095) starts only after Load so the first
            // merge sees the loaded local state. Fire-and-forget: it never
            // blocks the reader and stays local-only when offline/anonymous.
            _ = PreferencesSyncService.Instance.StartAsync();
            // Re-apply the stored central system-alert opt-in: idempotent topic
            // re-subscription covers reinstalls and token churn. Runs off the
            // startup path — no-op on unsupported platforms and when off.
            _ = PushNotificationService.Instance.ApplyEnabledPreferenceAsync(CancellationToken.None);
            // Local daily reminders are the replacement delivery lane (#3937):
            // this also performs the one-time legacy-topic retirement before
            // scheduling, preventing duplicate upgraded-install delivery.
            _ = DailyPerekReminderService.Instance.ApplyEnabledPreferenceAsync(CancellationToken.None);

            // Startup is local-first (#3886): wait only for the bundled reader
            // catalog and whatever starter/moadim snapshots already exist on
            // disk. Network refreshes never delay first readable navigation.
            var starterCacheLoad = StarterService.Instance.LoadCachedAsync();
            var moedCacheLoad = MoedService.Instance.LoadCachedAsync();
            await StartupRefreshGate.StartAfterLocalSnapshotsAsync(
                perekLoad,
                starterCacheLoad,
                moedCacheLoad,
                StarterService.Instance.TryRefreshAsync,
                MoedService.Instance.TryRefreshAsync);
        }
        #pragma warning disable S2221 // Deliberate failure boundary: a startup load failure proceeds offline to the reader instead of crashing the app
        catch (Exception ex) //NOSONAR — startup load failure is logged and the app proceeds offline to the reader.
        {
            #pragma warning restore S2221
            // The catalog load ran in parallel and may still be in flight here
            // (e.g. AppConfig threw before WhenAll was awaited). Observe its
            // fault — already faulted or faulting later — so it is never left
            // as an unobserved task exception.
            if (perekLoad != null)
            {
                _ = perekLoad.ContinueWith(
                    t => Console.Error.WriteLine($"Perek data load failed: {t.Exception}"),
                    CancellationToken.None,
                    TaskContinuationOptions.OnlyOnFaulted | TaskContinuationOptions.ExecuteSynchronously,
                    TaskScheduler.Default);
            }
            Console.Error.WriteLine($"Startup error: {ex}");
        }

        // Start monitoring connectivity changes so we can refresh when back online
        NetworkService.Instance.StartMonitoring();

        // Always open the reader — the app works without articles/authors
        await NavigateToMainPageAsync();
    }

    private static async Task NavigateToMainPageAsync()
    {
        Console.WriteLine("[Startup] Opening PerekPage in the existing ShellContent");
        await MainThread.InvokeOnMainThreadAsync(() => ((AppShell)Shell.Current).CompleteStartup());
        Console.WriteLine("[Startup] PerekPage startup completed");
    }
}
