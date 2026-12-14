using BibleOnSite.Tests.E2E.Fixtures;
using FlaUI.Core.AutomationElements;
using FlaUI.Core.Capturing;
using FlaUI.Core.Input;

namespace BibleOnSite.Tests.E2E.Pages;

/// <summary>Offline app instance for reader tests that need no API.</summary>
public sealed class OfflineReaderFixture : AppFixture
{
    protected override bool RequiresApi => false;
}

[CollectionDefinition("Offline reader", DisableParallelization = true)]
public sealed class OfflineReaderCollection : ICollectionFixture<OfflineReaderFixture>;

/// <summary>
/// #2624: the reading-tools action scrolls the active chapter back to its
/// heading without changing chapters or recreating the reader.
/// </summary>
[Collection("Offline reader")]
public sealed class PerekReselectScrollTests(OfflineReaderFixture fixture)
{
    [Fact]
    public async Task ScrollToStart_ReturnsScrolledPerekToItsHeading()
    {
        // A deterministic long perek (31 pesukim) regardless of today's reading.
        await fixture.OpenChapterFromHomeAsync("בראשית 1", "בראשית א");
        var list = fixture.FindByAutomationId("PasukimCollection");
        list.Should().NotBeNull("the regular reader's pasuk list is on screen");
        // Windows first realizes the chapter grid, then moves its heading into
        // the collection header. Measure once the heading shares the viewport.
        var heading = await fixture.WaitForElementAsync(window => window
            .FindAllDescendants(fixture.CF.ByAutomationId("PerekHeader"))
            .FirstOrDefault(header => !header.IsOffscreen && header.BoundingRectangle.Top >= list!.BoundingRectangle.Top
                && FirstVisiblePasuk() is { } first && first.BoundingRectangle.Top >= header.BoundingRectangle.Bottom),
            TimeSpan.FromSeconds(10));
        heading.Should().NotBeNull("the passage heading has joined the scrollable viewport");
        var initialHeadingTop = heading!.BoundingRectangle.Top;
        var initial = await fixture.WaitForElementAsync(_ => FirstVisiblePasuk());
        initial.Should().NotBeNull("the reader realizes its first verse");
        initial!.Name.Should().StartWith("א ", "the perek opens at its first pasuk");
        var initialOffset = initial.BoundingRectangle.Top - list!.BoundingRectangle.Top;

        ScrollReaderDown(list);
        var scrolled = await WaitForFirstPasukNotAsync("א ");
        scrolled.Should().BeTrue("the wheel gestures must actually move the list before the reselect");
        CaptureScreenshot("reselect-scrolled.png");

        var tools = await fixture.WaitForVisibleAsync("ReaderMenuButton");
        tools.Should().NotBeNull("the reader toolbar returns during scrolling");
        fixture.Invoke(tools!);
        var action = await fixture.WaitForVisibleAsync("ReaderScrollToStart");
        action.Should().NotBeNull("the reading tools expose the scroll-to-start action");
        fixture.Invoke(action!);

        var returnedHeading = await fixture.WaitForElementAsync(window => window
            .FindAllDescendants(fixture.CF.ByAutomationId("PerekHeader"))
            .FirstOrDefault(header => !header.IsOffscreen && Math.Abs(header.BoundingRectangle.Top - initialHeadingTop) <= 4),
            TimeSpan.FromSeconds(10));
        returnedHeading.Should().NotBeNull("the animation returns the heading to its original position above verse one");
        var backAtTop = await WaitForFirstPasukAsync("א ");
        backAtTop.Should().BeTrue("the reading tool scrolls the active list back to its first pasuk");
        var first = FirstVisiblePasuk()!;
        (first.BoundingRectangle.Top - list.BoundingRectangle.Top).Should()
            .BeInRange(initialOffset - 4, initialOffset + 4,
                "the first pasuk returns to its original position beneath the perek header");
        fixture.FindByAutomationId("PerekSource")!.Name.Should().Be("בראשית א",
            "the action keeps the same perek — no navigation or reload");
        CaptureScreenshot("reselect-top.png");
    }

    /// <summary>Wheel-scrolls the reader down a few screens.</summary>
    private void ScrollReaderDown(AutomationElement list)
    {
        fixture.ActivateWindow();
        var bounds = list.BoundingRectangle;
        var point = new System.Drawing.Point(
            (int)(bounds.Left + bounds.Width / 2), (int)(bounds.Top + bounds.Height / 2));
        Mouse.MoveTo(point);
        for (var i = 0; i < 6; i++)
        {
            // Negative wheel delta scrolls the content down, revealing later pesukim.
            fixture.AssertForeground();
            Mouse.Scroll(-4);
        }
    }

    /// <summary>The topmost rendered pasuk row — document order tracks the list top.</summary>
    private AutomationElement? FirstVisiblePasuk() =>
        fixture.MainWindow.FindAllDescendants(fixture.CF.ByAutomationId("PasukText"))
            .FirstOrDefault(element => !element.IsOffscreen && !string.IsNullOrWhiteSpace(element.Name));

    private async Task<bool> WaitForFirstPasukNotAsync(string prefix)
    {
        var deadline = DateTime.UtcNow.AddSeconds(15);
        while (DateTime.UtcNow < deadline)
        {
            if (FirstVisiblePasuk() is { } verse && !verse.Name.StartsWith(prefix, StringComparison.Ordinal))
            {
                return true;
            }
            await Task.Delay(250, TestContext.Current.CancellationToken);
        }
        return false;
    }

    private async Task<bool> WaitForFirstPasukAsync(string prefix)
    {
        var deadline = DateTime.UtcNow.AddSeconds(15);
        while (DateTime.UtcNow < deadline)
        {
            if (FirstVisiblePasuk()?.Name.StartsWith(prefix, StringComparison.Ordinal) == true)
            {
                return true;
            }
            await Task.Delay(250, TestContext.Current.CancellationToken);
        }
        return false;
    }

    private void CaptureScreenshot(string name)
    {
        var artifacts = Path.GetFullPath(Path.Join(AppContext.BaseDirectory, "..", "..", "..", "..", "..", ".artifacts"));
        Directory.CreateDirectory(artifacts);
        using var capture = Capture.Element(fixture.MainWindow);
        capture.ToFile(Path.Join(artifacts, name));
    }
}
