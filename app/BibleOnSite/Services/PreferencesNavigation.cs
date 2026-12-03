namespace BibleOnSite.Services;

/// <summary>Contextual entry to the same preferences used by the flyout.</summary>
public static class PreferencesNavigation
{
    internal const string StartPerushimDownloadParameter = "startPerushimDownload";
    private const string PacksRoute = "PreferencesPage?section=packs";

    public static Task OpenPerushimDownloadAsync(IAppNavigator navigator) =>
        navigator.GoToAsync(PacksRoute);

    public static Task StartPerushimDownloadAsync(IAppNavigator navigator) =>
        navigator.GoToAsync(PacksRoute, true, new Dictionary<string, object> { [StartPerushimDownloadParameter] = true });
}
