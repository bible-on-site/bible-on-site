using BibleOnSite.Tests.MobileE2E.Platforms;
using OpenQA.Selenium;
using OpenQA.Selenium.Appium;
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
    public void DailyPerekFromTheParashaReaderActivatesThePerekReader() => Scenario(() =>
    {
        Assert.NotEmpty(Page.FirstPasuk);

        // פרשה על הפרק → בראשית — a foreign-division reader is now active.
        Page.ReturnHome();
        Platform.Tap(Driver!, Page.ScrollToVisible("HomeParasha"));
        // iOS exposes the row as one accessible element and folds its child
        // labels into the announced heading. Target that actual tap surface,
        // retaining a single snapshot lookup and the existing tap deadline.
        // The gesture re-resolves when the row recycles between lookup and tap.
        for (var attempt = 0; attempt < 3; attempt++)
        {
            try
            {
                var bereshit = Page.RenderedElements("ParashaRow",
                    element => Platform.SemanticDescription(element) ?? element.Text)
                    .First(element => element.Text == "בראשית");
                Platform.Tap(Driver!, bereshit.Element);
                break;
            }
            catch (StaleElementReferenceException) when (attempt < 2)
            {
                // The list recycled the row between lookup and tap; rescan.
            }
        }
        Page.WaitFor("ParashaSource", element => !string.IsNullOrEmpty(element.Text));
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
