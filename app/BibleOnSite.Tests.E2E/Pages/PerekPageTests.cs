using BibleOnSite.Tests.E2E.Fixtures;
using FlaUI.Core.Input;
using FlaUI.Core.WindowsAPI;

namespace BibleOnSite.Tests.E2E.Pages;

[Collection("Offline reader")]
public class PerekPageTests(OfflineReaderFixture fixture)
{
    [Fact]
    public async Task DailyCard_OpensTheChapterShownOnHome()
    {
        await fixture.OpenHomeAsync();
        fixture.MainWindow.Title.Should().NotBeEmpty();
        (await fixture.WaitForVisibleAsync("HomeDailyPerek", TimeSpan.FromSeconds(30)))
            .Should().NotBeNull("the daily card is enabled after loading the packaged scripture");
        var dailySource = (await fixture.WaitForVisibleAsync("HomeDailySource"))?.Name
            ?? throw new InvalidOperationException("Home must show the source for its daily chapter.");
        string.IsNullOrWhiteSpace(dailySource).Should().BeFalse();

        await fixture.OpenDailyPerekAsync();

        var openedSource = (await fixture.WaitForVisibleAsync("PerekSource"))?.Name
            ?? throw new InvalidOperationException("The reader must show the source for its opened chapter.");
        openedSource.Should().Be(dailySource, "the card opens the same chapter it presents");
    }

    [Fact]
    public async Task PerekPage_LoadsPasukimFromDatabase()
    {
        await fixture.OpenDailyPerekAsync();
        var verse = await fixture.WaitForElementAsync(window => window
            .FindAllDescendants(fixture.CF.ByAutomationId("PasukText"))
            .FirstOrDefault(element => !element.IsOffscreen && !string.IsNullOrWhiteSpace(element.Name)));
        verse.Should().NotBeNull("at least one pasuk renders from the local database");
    }

    [Fact]
    public async Task PerekPage_DisplaysToolbarAndDockActions()
    {
        await fixture.OpenDailyPerekAsync();
        foreach (var id in new[] { "TopBarHomeButton", "ReaderMenuButton",
                     "TextButton", "PerushimChevronButton", "ArticlesButton", "ReadingTabButton" })
        {
            (await fixture.WaitForVisibleAsync(id)).Should().NotBeNull($"{id} is reachable in the reader");
        }

        var bookmarkActions = fixture.CF.ByAutomationId("ReaderBookmarkButton")
            .Or(fixture.CF.ByAutomationId("ReaderToolsBookmark"));
        fixture.MainWindow.FindAllDescendants(bookmarkActions)
            .Where(action => !action.IsOffscreen && action.BoundingRectangle is { Width: > 0, Height: > 0 })
            .Should().BeEmpty("bookmarking belongs inside the closed reading tools");
    }

    [Theory]
    [InlineData(VirtualKeyShort.NEXT, "בראשית יא")]
    [InlineData(VirtualKeyShort.PRIOR, "בראשית ט")]
    public async Task UnitKey_OpensTheAdjacentPerek(VirtualKeyShort key, string expected)
    {
        await fixture.OpenChapterFromHomeAsync("בראשית 10", "בראשית י");
        fixture.ActivateWindow();
        (await fixture.WaitForVisibleAsync("ReaderMenuButton"))!.Focus();
        Keyboard.Type(key);

        (await fixture.WaitForElementAsync(window => window
            .FindAllDescendants(fixture.CF.ByAutomationId("PerekSource").And(fixture.CF.ByName(expected)))
            .FirstOrDefault(element => !element.IsOffscreen)))
            .Should().NotBeNull("the desktop unit key opens the adjacent chapter");
    }
}
