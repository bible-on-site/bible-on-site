using BibleOnSite.Tests.E2E.Fixtures;
using FlaUI.Core.Capturing;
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

    [Fact]
    public async Task UnitKeys_StepThroughAdjacentPerakimInReadingDirection()
    {
        await fixture.OpenChapterFromHomeAsync("בראשית 10", "בראשית י");
        (await fixture.WaitForRealizedPasukAsync("בראשית י"))
            .Should().NotBeNull("the test starts from the centered Genesis 10 reader");

        // Hebrew reading advances leftwards: Left is next and Right is previous.
        CaptureScreenshot("unit-key-left-before.png");
        await StepAndWaitAsync(VirtualKeyShort.LEFT, "בראשית יא");
        CaptureScreenshot("unit-key-left-after.png");

        CaptureScreenshot("unit-key-right-before.png");
        await StepAndWaitAsync(VirtualKeyShort.RIGHT, "בראשית י");
        CaptureScreenshot("unit-key-right-after.png");

        await StepAndWaitAsync(VirtualKeyShort.NEXT, "בראשית יא");
        await StepAndWaitAsync(VirtualKeyShort.PRIOR, "בראשית י");
    }

    private async Task StepAndWaitAsync(VirtualKeyShort key, string expected)
    {
        fixture.PostKeyToInputSite(key);
        (await fixture.WaitForRealizedPasukAsync(expected))
            .Should().NotBeNull($"{key} opens the centered adjacent chapter {expected}");
    }

    private void CaptureScreenshot(string name)
    {
        var artifacts = Path.GetFullPath(Path.Join(AppContext.BaseDirectory, "..", "..", "..", "..", "..", ".artifacts"));
        Directory.CreateDirectory(artifacts);
        using var capture = Capture.Element(fixture.MainWindow);
        capture.ToFile(Path.Join(artifacts, name));
    }
}
