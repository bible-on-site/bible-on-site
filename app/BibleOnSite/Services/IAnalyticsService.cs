namespace BibleOnSite.Services;

/// <summary>
/// Analytics service for screen tracking (Firebase Analytics on Android/iOS, no-op elsewhere).
/// Screen names are readable public labels; shared screens use the website
/// path as their class and include their screen family and content identity.
/// </summary>
public interface IAnalyticsService
{
    /// <summary>
    /// Logs the current screen (GA4 screen_view) with only the logical name
    /// and class.
    /// </summary>
    void SetScreen(string screenName, string? screenClassOverride);

    /// <summary>
    /// Logs the current screen (GA4 screen_view) with public content-identity
    /// parameters (ids and labels) for report drill-down (#3378).
    /// </summary>
    void SetScreen(string screenName, string? screenClassOverride,
        IReadOnlyDictionary<string, object>? parameters);
}
