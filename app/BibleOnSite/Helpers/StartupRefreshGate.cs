namespace BibleOnSite.Helpers;

/// <summary>
/// The local-first startup navigation gate (#3886).
/// </summary>
internal static class StartupRefreshGate
{
    /// <summary>
    /// Await only bundled/disk data. API refreshes start after those disk
    /// reads (so fresh network data cannot be overwritten by a slower cache
    /// read) but stay fire-and-forget, leaving reader navigation unblocked.
    /// </summary>
    public static async Task StartAfterLocalSnapshotsAsync(
        Task perekLoad,
        Task starterCacheLoad,
        Task moedCacheLoad,
        Func<Task> refreshStarter,
        Func<Task> refreshMoed)
    {
        await Task.WhenAll(perekLoad, starterCacheLoad, moedCacheLoad);
        _ = refreshStarter();
        _ = refreshMoed();
    }
}
