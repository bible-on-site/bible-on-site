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
        Page.Tap(Platform.FlyoutButton);
        // The last drawer row sits below the fold on taller drawers (CI's
        // Pixel 7); scroll the drawer to it rather than tapping blind, then
        // tap through the page helper so a recycled view re-resolves.
        Page.ScrollFlyoutTo("FlyoutPreferences");
        Page.Tap("FlyoutPreferences");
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
    public void SeekRecoversAnOvershotFlyoutItem() => Scenario(() =>
    {
        Page.Tap(Platform.FlyoutButton);
        // Same overshoot inside the flyout drawer on its FIRST row: a bottom
        // row can never pass the top edge (the scroll clamps at the end), but
        // a leading row does once deeper items fill the viewport. At densities
        // where the item list already fits the drawer (the Android CI
        // emulator), nothing can scroll off — skip rather than assert an
        // unreachable precondition.
        var id = "FlyoutAlHaperek";
        if (!ScrolledOffscreen(id, () => Page.DragFlyoutSurface(down: true)))
        {
            Assert.Skip($"the flyout fits its viewport at this density, so {id} cannot overshoot");
        }
        Assert.NotNull(Page.ScrollFlyoutTo(id));
    });

    // Observe the target before scrolling so the seek must reverse to
    // recover it. Android prunes an offscreen node from the source tree;
    // iOS keeps the node and marks it hidden, so both use the display flag.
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
