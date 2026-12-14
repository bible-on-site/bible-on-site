using BibleOnSite.Tests.MobileE2E.Platforms;
using Xunit;

namespace BibleOnSite.Tests.MobileE2E;

// #3263: a new learning destination must activate its own division,
// including when the previous reader was a parasha.
[Collection("Mobile device")]
[Trait("Category", "MobileE2E")]
[Trait("Platform", "Shared")]
public sealed class HomeReaderDestinationTests(ITestOutputHelper output, MobileDeviceSession session)
    : MobileDeviceTest(output, session)
{
    [Fact]
    public void HomeTermsTileRemainsReachable() => Scenario(() =>
    {
        Page.ReturnHome();
        Page.ScrollToVisible("HomeTerms");
        SaveDiagnostics("HomeTermsTile", "visible");
    });

    [Fact]
    public void DailyPerekFromTheParashaReaderActivatesThePerekReader() => Scenario(() =>
    {
        Assert.NotEmpty(Page.FirstPasuk);

        // פרשה על הפרק → בראשית — a foreign-division reader is now active.
        Page.ReturnHome();
        Page.ScrollToVisible("HomeParasha");
        Page.Tap("HomeParasha");
        // A row can appear after the page transition. The iOS snapshot's Text
        // is the announced label, while Android puts it in the description.
        var parashaDeadline = DateTime.UtcNow.AddSeconds(45);
        Page.Tap("ParashaRow", element => (Platform is AndroidPlatformAdapter
            ? Platform.SemanticDescription(element) ?? element.Text
            : element.Text) == "בראשית", parashaDeadline - DateTime.UtcNow);
        Page.WaitFor("ParashaSource", element => !string.IsNullOrEmpty(element.Text), parashaDeadline - DateTime.UtcNow);
        SaveDiagnostics("ParashaReaderOpen", "passed");

        // The daily chapter opens the perek division with its own toolbar.
        Page.ReturnHome();
        Page.ScrollToVisible("HomeDailyPerek");
        Page.WaitForStartup();

        Page.WaitFor("PerekSource", element => !string.IsNullOrEmpty(element.Text));
        Assert.Empty(Page.RenderedElements("ParashaSource"));
        Assert.Empty(Page.RenderedElements("ParashaUnitHeading"));
        Assert.NotEmpty(Page.FirstPasuk);
        SaveDiagnostics("PerekReaderActive", "passed");
    });
}
