using Xunit;

namespace BibleOnSite.Tests.MobileE2E;

// #3746's merge group was ejected when the display-preferences seek in
// FirebaseEmulatorSyncTests timed out: one scroll step can carry the target
// across the viewport (the injected drag releases with fling inertia), a
// fully offscreen node is absent from the source tree, and the
// downward-only seek then had no way back. This scenario forces exactly
// that overshot state — the switch scrolled past the top edge — and asserts
// the seek still reaches it.
[Collection("Mobile device")]
[Trait("Category", "MobileE2E")]
[Trait("Platform", "Shared")]
public sealed class ScrollSeekRecoveryTests(ITestOutputHelper output, MobileDeviceSession session)
    : MobileDeviceTest(output, session)
{
    [Fact]
    public void SeekRecoversAStepOvershotPastTheViewport() => Scenario(() =>
    {
        Page.OpenReaderPreferences();
        Page.Tap("SettingsDisplayRow");
        // Start with a visible control in the first card. A large setup
        // swipe can carry a deeper control across the entire viewport
        // between observations, before the recovery even begins.
        const string id = "FontFactorSlider";
        Assert.True(ScrolledOffscreen(id, () => Platform.ScrollPageDown(Driver!)),
            $"the display preferences never scrolled {id} off the viewport");
        Assert.NotNull(Page.ScrollToVisible(id));
    });

    [Fact]
    public void SeekRecoversAnOvershotHomeTile() => Scenario(() =>
    {
        Page.ReturnHome();
        const string id = "HomeDailyPerek";
        Assert.True(ScrolledOffscreen(id, () => Platform.ScrollPageDown(Driver!)),
            "the Home daily card never left the viewport");
        Assert.NotNull(Page.ScrollToVisible(id));
    });

    private bool ScrolledOffscreen(string id, Action scrollDown)
    {
        Page.WaitFor(id);
        var locator = Platform.AutomationId(id);
        for (var step = 0; step < 8; step++)
        {
            scrollDown();
            if (Displayed(locator) is false)
            {
                return true;
            }
        }
        return false;
    }

    // null when the tree churned mid-read: no observation either way.
    private bool? Displayed(OpenQA.Selenium.By locator)
    {
        try
        {
            return Driver!.FindElements(locator).Any(element => element.Displayed);
        }
        catch (OpenQA.Selenium.StaleElementReferenceException)
        {
            return null;
        }
    }
}
