using BibleOnSite.Tests.E2E.Fixtures;
using BibleOnSite.Tests.E2E.Pages;
using FlaUI.Core.Capturing;

namespace BibleOnSite.Tests.E2E.Navigation;

/// <summary>#3263 regression: Home must switch from a parasha reader to
/// the daily perek, even when a parasha is the last reader on the stack.</summary>
[Collection("Offline reader")]
public sealed class HomeReaderDestinationTests(OfflineReaderFixture fixture)
{
    [Fact]
    public async Task OpeningNoach_AlignsTheTitleAndVisibleReaderUnit()
    {
        await fixture.OpenHomeTileAsync("HomeParasha");
        var noach = await fixture.WaitForElementAsync(
            window => window.FindAllDescendants(fixture.CF.ByAutomationId("ParashaName").And(fixture.CF.ByName("נח")))
                .FirstOrDefault(element => !element.IsOffscreen),
            TimeSpan.FromSeconds(10));
        noach.Should().NotBeNull("the נח row must be listed");
        AppFixture.InvokeContainingRow(noach!);

        var title = await fixture.WaitForElementAsync(
            window => window.FindFirstDescendant(fixture.CF.ByAutomationId("ParashaSource").And(fixture.CF.ByName("פרשת נח"))),
            TimeSpan.FromSeconds(10));
        title.Should().NotBeNull("the reader title identifies the selected unit");
        var heading = await fixture.WaitForElementAsync(
            window => window.FindAllDescendants(fixture.CF.ByAutomationId("ParashaUnitHeading").And(fixture.CF.ByName("פרשת נח")))
                .FirstOrDefault(fixture.HasCenterInsideWindow),
            TimeSpan.FromSeconds(30));
        heading.Should().NotBeNull("the carousel must show the selected unit, not the first item");
    }

    [Fact]
    public async Task DailyPerekFromTheParashaReader_ActivatesThePerekReader()
    {
        await fixture.OpenHomeTileAsync("HomeParasha");

        // בראשית — the first unit in the פרשה על הפרק listing.
        var bereshit = await fixture.WaitForElementAsync(
            window => window.FindAllDescendants(fixture.CF.ByAutomationId("ParashaName"))
                .FirstOrDefault(element => !element.IsOffscreen && element.Name == "בראשית"),
            TimeSpan.FromSeconds(10));
        bereshit.Should().NotBeNull("the בראשית row must be listed");
        AppFixture.InvokeContainingRow(bereshit!);

        var parashaSource = await fixture.WaitForElementAsync(
            window => window.FindFirstDescendant(fixture.CF.ByAutomationId("ParashaSource")),
            TimeSpan.FromSeconds(10));
        parashaSource.Should().NotBeNull("the parasha reader must be active after opening בראשית");
        CaptureScreenshot("home-parasha-reader.png");

        await fixture.OpenDailyPerekAsync();

        var perekSource = await fixture.WaitForElementAsync(
            window => window.FindAllDescendants(fixture.CF.ByAutomationId("PerekSource"))
                .FirstOrDefault(element => !element.IsOffscreen),
            TimeSpan.FromSeconds(10));
        perekSource.Should().NotBeNull("opening the daily card must activate the perek reader");
        fixture.MainWindow.FindAllDescendants(fixture.CF.ByAutomationId("ParashaSource"))
            .Should().NotContain(element => !element.IsOffscreen,
            "the parasha reader must not stay active after opening the daily card");

        // The shared fixture may leave the reader in either display mode,
        // and the two containers are mutually exclusive: list mode shows
        // PasukimCollection with realized PasukText rows, תיקון קוראים mode
        // shows TikkunScrollView with the rendered TikkunText flow. A single
        // wait must accept either — a bare PerekSource could still be the
        // empty reader shell mid-load. TikkunText itself surfaces as soon
        // as the mode flips, but the drawable collapses the view to its
        // 8-unit padding until words layout — a tall bounding box is the
        // realized-content signal there. The empty view still measures ~101
        // units at first layout, so the bar must sit above that, not just
        // above the collapsed padding.
        const double realizedFlowHeight = 150;
        (await fixture.WaitForElementAsync(
            window => window.FindAllDescendants(fixture.CF.ByAutomationId("PasukText"))
                    .FirstOrDefault(element => !element.IsOffscreen && element.Name.Length > 0)
                ?? window.FindAllDescendants(fixture.CF.ByAutomationId("TikkunText"))
                    .FirstOrDefault(element => !element.IsOffscreen
                        && element.BoundingRectangle.Height > realizedFlowHeight),
            TimeSpan.FromSeconds(60)))
            .Should().NotBeNull("pasuk content must render in whichever reader mode is active");
        CaptureScreenshot("home-back-on-perek-reader.png");
    }

    private void CaptureScreenshot(string name)
    {
        var artifacts = Path.GetFullPath(Path.Join(AppContext.BaseDirectory, "..", "..", "..", "..", "..", ".artifacts"));
        Directory.CreateDirectory(artifacts);
        Capture.Element(fixture.MainWindow).ToFile(Path.Join(artifacts, name));
    }
}
