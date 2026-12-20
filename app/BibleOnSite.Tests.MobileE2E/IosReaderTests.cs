using System.Drawing;
using OpenQA.Selenium;
using Xunit;

namespace BibleOnSite.Tests.MobileE2E;

// iPhone reader controls and the full-width landscape reader (#1308).
[Collection("Mobile device")]
[Trait("Category", "MobileE2E")]
[Trait("Platform", "iOS")]
public sealed class IosReaderTests(ITestOutputHelper output, MobileDeviceSession session)
    : MobileDeviceTest(output, session)
{
    [Fact]
    public void ReaderHomeActionReturnsToUsableHome() => Scenario(() =>
    {
        var source = Page.Source;
        Page.ReturnHome();
        Page.WaitFor("HomeGlobalSearch", element => element.Enabled);
        Page.WaitForStartup();
        Assert.Equal(source, Page.Source);
    });

    [Fact]
    public void LandscapeReaderSpansTheWindowWidth() => Scenario(() =>
    {
        try
        {
            Driver!.Orientation = ScreenOrientation.Landscape;
            var window = WaitForLandscapeWindow();
            var frame = Page.WaitForStableFrame("PasukimCollection");
            SaveDiagnostics("LandscapeReaderSpansTheWindowWidth-landscape", "passed");
            Assert.True(frame.Location.X <= 24,
                $"PasukimCollection starts {frame.Location.X}pt from the left of a {window.Width}pt window: " +
                "the reader keeps its small page margin but must not sit inside the landscape safe-area band (#1308).");
            Assert.True(frame.Location.X + frame.Size.Width >= window.Width - 24,
                $"PasukimCollection ends {window.Width - frame.Location.X - frame.Size.Width}pt before the right of a {window.Width}pt window: " +
                "the reader keeps its small page margin but must not sit inside the landscape safe-area band (#1308).");
        }
        finally
        {
            Driver!.Orientation = ScreenOrientation.Portrait;
            Page.WaitForStableFrame("PasukimCollection");
        }
    });

    private Size WaitForLandscapeWindow()
    {
        var timeout = TimeSpan.FromSeconds(15);
        var deadline = DateTime.UtcNow.Add(timeout);
        while (DateTime.UtcNow < deadline)
        {
            // Deliberately bypasses the DriverTelemetry window cache: this loop
            // must observe the resize that setOrientation only starts.
            var size = Driver!.Manage().Window.Size;
            if (size.Width > size.Height)
            {
                return size;
            }
            Thread.Sleep(200);
        }
        throw new WebDriverTimeoutException($"The simulator never reported a landscape window within {timeout.TotalSeconds} seconds.");
    }
}
