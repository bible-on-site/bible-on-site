using BibleOnSite.Tests.E2E.Fixtures;
using FlaUI.Core.Definitions;

namespace BibleOnSite.Tests.E2E.Pages;

[Collection("Offline reader")]
public sealed class WindowsHomeDesktopTests(OfflineReaderFixture fixture)
{
    [Fact]
    public async Task WindowsHomeDesktop_ReflowsInRtlAndKeepsTilesInvokable()
    {
        (await fixture.WaitForVisibleAsync("HomePreferences")).Should().NotBeNull("the app starts on Home");
        var scale = fixture.WindowScale();
        var desktop = fixture.Automation.GetDesktop().BoundingRectangle;
        var wideWidth = Math.Min(1240, desktop.Width / scale - 60);
        var height = Math.Min(840, desktop.Height / scale - 60);
        await fixture.ResizeLogicalAsync(wideWidth, height);
        fixture.MainWindow.BoundingRectangle.Width.Should().BeGreaterThanOrEqualTo(1100);

        var (wideParasha, wideMoadim) = await FindVisibleBannersAsync();
        var right = wideParasha.BoundingRectangle;
        var left = wideMoadim.BoundingRectangle;
        Console.WriteLine($"Wide Home at scale {scale}: Parasha {right}, Moadim {left}");
        (Math.Abs(right.Top - left.Top) / scale).Should().BeLessThanOrEqualTo(12,
            "the banners share a row even when their content wraps to different heights");
        right.Left.Should().BeGreaterThanOrEqualTo(left.Right, "the first RTL banner is on the right");
        ((right.Right - left.Left) / scale).Should().BeGreaterThan(680);
        AssertInvokable(wideParasha);
        AssertInvokable(wideMoadim);

        await fixture.ResizeLogicalAsync(720, height);

        var (narrowParasha, narrowMoadim) = await FindVisibleBannersAsync();
        Console.WriteLine($"Narrow Home: Parasha {narrowParasha.BoundingRectangle}, Moadim {narrowMoadim.BoundingRectangle}");
        narrowParasha.BoundingRectangle.Bottom.Should().BeLessThanOrEqualTo(
            narrowMoadim.BoundingRectangle.Top, "the first banner stacks above the second");
        AssertInvokable(narrowParasha);
        AssertInvokable(narrowMoadim);

        HomeScroll().SetScrollPercent(-1, 0);
        foreach (var id in new[] { "HomeIndex", "HomeCalendar", "HomeTanahpedia", "HomeAuthors", "HomeTerms" })
        {
            AssertInvokable(await ScrollToTileAsync(id));
        }

        HomeScroll().SetScrollPercent(-1, 0);
        (await ScrollToTileAsync("HomeIndex")).AsButton().Invoke();
        (await fixture.WaitForVisibleAsync("PerekPickerCancel")).Should().NotBeNull(
            "the native Home index action opens the picker after resizing");
    }

    private async Task<AutomationElement> ScrollToTileAsync(string id)
    {
        var scroll = HomeScroll();
        var tile = await fixture.WaitForElementAsync(window =>
        {
            var visible = FindVisibleTile(window, id);
            if (visible is null && scroll.VerticalScrollPercent.Value < 100)
            {
                scroll.Scroll(ScrollAmount.NoAmount, ScrollAmount.SmallIncrement);
            }
            return visible;
        }, TimeSpan.FromSeconds(15));
        tile.Should().NotBeNull($"{id} must be visible while scrolling Home");
        return tile!;
    }

    private async Task<(AutomationElement Parasha, AutomationElement Moadim)> FindVisibleBannersAsync()
    {
        var scroll = HomeScroll();
        var scale = fixture.WindowScale();
        scroll.SetScrollPercent(-1, 0);

        AutomationElement? moadim = null;
        var parasha = await fixture.WaitForElementAsync(window =>
        {
            var first = FindVisibleTile(window, "HomeParasha");
            moadim = FindVisibleTile(window, "HomeMoadim");
            if (first is not null && moadim is not null
                && first.BoundingRectangle.Height >= 200 * scale
                && moadim.BoundingRectangle.Height >= 200 * scale)
            {
                return first;
            }
            if (scroll.VerticalScrollPercent.Value < 100)
            {
                scroll.Scroll(ScrollAmount.NoAmount, ScrollAmount.SmallIncrement);
            }
            return null;
        }, TimeSpan.FromSeconds(15));

        parasha.Should().NotBeNull("both banners must be measurable in the same viewport");
        return (parasha!, moadim!);
    }

    private AutomationElement? FindVisibleTile(AutomationElement window, string id) =>
        window.FindAllDescendants(fixture.CF.ByAutomationId(id))
            .FirstOrDefault(tile => !tile.IsOffscreen && tile.BoundingRectangle.Width > 0
                && fixture.HasCenterInsideWindow(tile));

    private FlaUI.Core.Patterns.IScrollPattern HomeScroll() =>
        fixture.FindByAutomationId("HomeScrollView")!.Patterns.Scroll.Pattern;

    private static void AssertInvokable(AutomationElement element)
    {
        element.IsOffscreen.Should().BeFalse();
        element.IsEnabled.Should().BeTrue();
        element.Patterns.Invoke.TryGetPattern(out _).Should().BeTrue(
            $"{element.AutomationId} must remain a native invokable control");
    }
}
