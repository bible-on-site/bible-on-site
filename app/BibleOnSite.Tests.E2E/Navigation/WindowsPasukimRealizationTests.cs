using BibleOnSite.Tests.E2E.Fixtures;
using FlaUI.Core.AutomationElements;
using FlaUI.Core.Capturing;

namespace BibleOnSite.Tests.E2E.Navigation;

public sealed class NestedPasukimRealizationFixture : AppFixture
{
    protected override bool RequiresApi => false;
    protected override bool UseLegacyNavigation => true;
}

[CollectionDefinition(nameof(NestedPasukimRealizationCollection), DisableParallelization = true)]
public sealed class NestedPasukimRealizationCollection : ICollectionFixture<NestedPasukimRealizationFixture>;

/// <summary>
/// #3969 device regression: a startup-time resize must not let the outer
/// carousel anchor on a recycled wrong perek and leave the nested reader list empty.
/// </summary>
[Collection(nameof(NestedPasukimRealizationCollection))]
public sealed class WindowsPasukimRealizationTests(NestedPasukimRealizationFixture fixture)
{
    [Fact]
    public async Task StartupResizeBeforeFirstLayout_RealizesNestedPasukimRows()
    {
        // The fixture returns as soon as the window exists, so moving/resizing here
        // still races the reader's first carousel layout — the original #3969 repro.
        await MoveWindowOntoScreenAsync();
        await fixture.ResizeLogicalAsync(1100, 720);

        var source = await fixture.WaitForElementAsync(window =>
            window.FindAllDescendants(fixture.CF.ByAutomationId("PerekSource"))
                .FirstOrDefault(IsUsableSource),
            TimeSpan.FromSeconds(30));
        source.Should().NotBeNull("the centered reader must be active before the nested-list assertion");
        var expectedSourceName = source!.Name;

        await EnsureNavigationPaneShownAsync();

        var pasuk = await fixture.WaitForRealizedPasukAsync(
            () => CaptureScreenshot("3969-nested-pasukim-timeout.png"), expectedSourceName);
        pasuk.Should().NotBeNull(
            $"the centered reader must stay on {expectedSourceName} and realize its rows after a startup resize; " +
            "a centered EmptyView is the #3969 wrong-cell virtualization failure");
    }

    private bool IsUsableSource(AutomationElement element)
    {
        try
        {
            return !string.IsNullOrWhiteSpace(element.Name) && fixture.HasCenterInsideWindow(element);
        }
        catch (FlaUI.Core.Exceptions.PropertyNotSupportedException)
        {
            return false;
        }
        catch (System.Runtime.InteropServices.COMException)
        {
            // The virtualized carousel can invalidate a peer while UIA is reading it.
            return false;
        }
    }

    private async Task EnsureNavigationPaneShownAsync()
    {
        var flyout = fixture.FindByAutomationId("FlyoutScrollView");
        if (flyout is { IsOffscreen: false })
        {
            return;
        }

        var navigation = await fixture.WaitForElementAsync(window =>
            window.FindFirstDescendant(fixture.CF.ByAutomationId("TitleBarNavigationButton")), TimeSpan.FromSeconds(10));
        navigation.Should().NotBeNull("Windows navigation lives in the title bar");
        fixture.ActivateWindow();
        fixture.Click(navigation!);

        flyout = await fixture.WaitForElementAsync(window =>
            window.FindFirstDescendant(fixture.CF.ByAutomationId("FlyoutScrollView")), TimeSpan.FromSeconds(10));
        flyout.Should().NotBeNull("the wide window must dock the navigation pane");
    }

    private async Task MoveWindowOntoScreenAsync()
    {
        var deadline = DateTime.UtcNow.AddSeconds(30);
        while (true)
        {
            try
            {
                fixture.MainWindow.Patterns.Transform.Pattern.Move(20, 20);
                fixture.MainWindow.Focus();
                return;
            }
            catch (Exception ex) when ((ex is System.Runtime.InteropServices.COMException ||
                ex is InvalidOperationException || ex is TimeoutException ||
                ex is FlaUI.Core.Exceptions.ElementNotAvailableException) && DateTime.UtcNow < deadline)
            {
                await Task.Delay(200);
            }
        }
    }

    private void CaptureScreenshot(string name)
    {
        var artifacts = Path.GetFullPath(Path.Join(AppContext.BaseDirectory, "..", "..", "..", "..", "..", ".artifacts"));
        Directory.CreateDirectory(artifacts);
        Capture.Element(fixture.MainWindow).ToFile(Path.Join(artifacts, name));
    }
}
