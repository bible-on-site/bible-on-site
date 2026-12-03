using BibleOnSite.Services;
using Moq;

namespace BibleOnSite.Tests.Services;

public class PreferencesNavigationTests
{
    [Fact]
    public async Task PerushimShortcut_EntersPreferencesAtPacks_AsOneHistoryEntry()
    {
        var navigator = new Mock<IAppNavigator>();
        navigator.Setup(n => n.GoToAsync(It.IsAny<string>())).Returns(Task.CompletedTask);

        await PreferencesNavigation.OpenPerushimDownloadAsync(navigator.Object);

        navigator.Verify(n => n.GoToAsync("PreferencesPage?section=packs"), Times.Once);
        navigator.VerifyNoOtherCalls();
    }

    [Fact]
    public async Task PerushimSheetDownload_RequestsInstallationAsOneHistoryEntry()
    {
        var navigator = new Mock<IAppNavigator>();
        navigator.Setup(n => n.GoToAsync(It.IsAny<string>(), true, It.IsAny<IDictionary<string, object>>()))
            .Returns(Task.CompletedTask);

        await PreferencesNavigation.StartPerushimDownloadAsync(navigator.Object);

        navigator.Verify(n => n.GoToAsync("PreferencesPage?section=packs", true,
            It.Is<IDictionary<string, object>>(query => IsPerushimInstallRequest(query))),
            Times.Once);
        navigator.VerifyNoOtherCalls();
    }

    private static bool IsPerushimInstallRequest(IDictionary<string, object> query) =>
        query.Count == 1 && query.TryGetValue("startPerushimDownload", out var start) && start is true;
}
