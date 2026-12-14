using BibleOnSite.Helpers;

namespace BibleOnSite.Services;

/// <summary>
/// Monitors network connectivity and triggers background refresh of cached data
/// when the device comes back online.
/// </summary>
public class NetworkService
{
    private static readonly Lazy<NetworkService> _instance = new(() => new NetworkService());
    public static NetworkService Instance => _instance.Value;

    private bool _wasOffline;
    private bool _monitoring;
    private readonly IConnectivity _connectivity;
    private readonly Func<Task> _refresh;

    private NetworkService() : this(Connectivity.Current, RefreshAllBound) { }

    /// <summary>The production refresh set — bound lazily so the singletons
    /// resolve on recovery, not at construction.</summary>
    internal static async Task RefreshAllBound()
    {
        await RefreshAllAsync(StarterService.Instance, MoedService.Instance);
        // Connectivity recovery is the retry point for a deferred legacy-topic
        // retirement/registration reconcile as well as cache refresh (#3937).
        await PushNotificationService.Instance.ApplyEnabledPreferenceAsync(CancellationToken.None);
        await DailyPerekReminderService.Instance.ApplyEnabledPreferenceAsync(CancellationToken.None);
    }

    /// <summary>Every API-backed cache refreshes together on connectivity
    /// recovery — starter data first, then the moadim catalogue (#3261), so a
    /// catalogue edit lands without an app-store release. Internal so the
    /// refresh set itself is unit-testable with in-memory services.</summary>
    internal static async Task RefreshAllAsync(StarterService starter, MoedService moed)
    {
        await starter.TryRefreshAsync();
        await moed.TryRefreshAsync();
    }

    public NetworkService(IConnectivity connectivity, Func<Task> refresh)
    {
        _connectivity = connectivity;
        _refresh = refresh;
        // Seed the initial state
        _wasOffline = _connectivity.NetworkAccess != NetworkAccess.Internet;
    }

    /// <summary>
    /// Whether the device currently has internet access.
    /// </summary>
    public static bool IsOnline =>
        Connectivity.Current.NetworkAccess == NetworkAccess.Internet;

    /// <summary>
    /// Starts listening for connectivity changes.
    /// Call once from App startup (after LoadingPage navigates).
    /// </summary>
    public void StartMonitoring()
    {
        if (_monitoring)
        {
            return;
        }
        _monitoring = true;
        _connectivity.ConnectivityChanged += OnConnectivityChanged;
        DebugLog.Write($"[Network] Monitoring started. Online={_connectivity.NetworkAccess == NetworkAccess.Internet}");
    }

    private async void OnConnectivityChanged(object? sender, ConnectivityChangedEventArgs e)
    {
        var isNowOnline = e.NetworkAccess == NetworkAccess.Internet;
        DebugLog.Write($"[Network] Connectivity changed: {e.NetworkAccess} (online={isNowOnline})");

        var shouldRefresh = isNowOnline && _wasOffline;
        // Record the transition before awaiting; duplicate notifications during a
        // refresh must not start more requests for the same offline period.
        _wasOffline = !isNowOnline;
        if (shouldRefresh)
        {
            DebugLog.Write("[Network] Back online — refreshing starter data");
            // Refresh starter data in background so article counts etc. become available
            try
            {
                await _refresh();
            }
            #pragma warning disable S2221 // Deliberate failure boundary: connectivity-refresh failure is log-only
            catch (Exception ex) //NOSONAR — connectivity-refresh failure is log-only.
            {
                #pragma warning restore S2221
                Console.Error.WriteLine($"[Network] Refresh failed: {ex.Message}");
            }
        }
    }
}
