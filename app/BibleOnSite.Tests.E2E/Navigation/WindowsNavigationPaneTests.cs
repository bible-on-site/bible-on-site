using BibleOnSite.Tests.E2E.Pages;
using FlaUI.Core.AutomationElements;
using FlaUI.Core.Capturing;

namespace BibleOnSite.Tests.E2E.Navigation;

/// <summary>
/// #3923 device regression: opening the Windows navigation overlay or docking
/// pane must neither swap the active perek nor expose adjacent carousel pages.
/// </summary>
[Collection("Offline reader")]
public sealed class WindowsNavigationPaneTests(OfflineReaderFixture fixture)
{
    [Fact]
    public async Task OverlayOpenAndBackClose_PreservesTheScrolledPerek()
    {
        // Put the restored window fully on the visible screen before reading
        // UIA geometry. The shell waits for its initial navigation to settle
        // before swapping in the reader, so this resize no longer has to avoid
        // startup.
        await PrepareWindowAsync(720, 720);
        var source = await WaitForSourceAsync();
        var chapter = source.Name;
        var list = await fixture.WaitForElementAsync(window =>
            window.FindAllDescendants(fixture.CF.ByAutomationId("PasukimCollection"))
                .FirstOrDefault(HasCenterInsideWindow), TimeSpan.FromSeconds(30));
        list.Should().NotBeNull("the regular reader list must be active");
        await WaitForVisiblePasukAsync();
        ScrollReaderDown(list!);
        var scrolledPasuk = await fixture.WaitForElementAsync(window =>
            window.FindAllDescendants(fixture.CF.ByAutomationId("PasukText"))
                .FirstOrDefault(element => HasCenterInsideWindow(element) && element.Name.Length > 0 && !element.Name.StartsWith("א ", StringComparison.Ordinal)));
        scrolledPasuk.Should().NotBeNull("the reader must really scroll before the overlay opens");
        var pasukName = scrolledPasuk!.Name;

        var navigation = await TitleBarNavigationAsync();
        var navBottom = navigation.BoundingRectangle.Bottom;
        Invoke(navigation);
        var flyout = await fixture.WaitForElementAsync(window =>
            window.FindFirstDescendant(fixture.CF.ByAutomationId("FlyoutScrollView")), TimeSpan.FromSeconds(10));
        flyout.Should().NotBeNull("the hamburger opens the navigation overlay");
        var firstRow = await fixture.WaitForElementAsync(window =>
            window.FindFirstDescendant(fixture.CF.ByAutomationId("FlyoutAlHaperek")), TimeSpan.FromSeconds(5));
        firstRow.Should().NotBeNull();
        firstRow!.BoundingRectangle.Top.Should().BeGreaterThanOrEqualTo(navBottom - 1,
            "the visible sidebar starts below the window title bar rather than running under it");
        CaptureScreenshot("3923-narrow-overlay-open.png");
        (await fixture.WaitForElementAsync(window =>
            window.FindAllDescendants(fixture.CF.ByAutomationId("FlyoutAlHaperek"))
                .FirstOrDefault(row => row.FrameworkAutomationElement.HasKeyboardFocus), TimeSpan.FromSeconds(5)))
            .Should().NotBeNull("opening the overlay moves keyboard focus into its first destination");
        (await WaitForSourceAsync()).Name.Should().Be(chapter);

        var back = await fixture.WaitForElementAsync(window =>
            window.FindFirstDescendant(fixture.CF.ByAutomationId("TitleBarBackButton")), TimeSpan.FromSeconds(5));
        back.Should().NotBeNull();
        back!.IsEnabled.Should().BeTrue("Back first owns dismissal of the open overlay");
        Invoke(back);

        (await WaitForFlyoutHiddenAsync()).Should().BeTrue("Back closes the overlay before navigation");
        (await WaitForSourceAsync()).Name.Should().Be(chapter);
        fixture.MainWindow.FindAllDescendants(fixture.CF.ByAutomationId("PasukText"))
            .Where(HasCenterInsideWindow)
            .Select(element => element.Name)
            .Should().Contain(pasukName, "the same scrolled position remains realized after overlay close");
        (await fixture.WaitForElementAsync(window =>
            window.FindAllDescendants(fixture.CF.ByAutomationId("TitleBarNavigationButton"))
                .FirstOrDefault(button => button.FrameworkAutomationElement.HasKeyboardFocus), TimeSpan.FromSeconds(5)))
            .Should().NotBeNull("dismissing the overlay restores focus to the title-bar hamburger");
        CaptureScreenshot("3923-narrow-overlay-closed.png");
    }

    [Fact]
    public async Task CrossingTheDockOverlayBreakpoint_PreservesTheOpenPaneChoiceAndPerek()
    {
        await PrepareWindowAsync(1100, 720);
        var source = await WaitForSourceAsync();
        var chapter = source.Name;

        var flyout = fixture.FindByAutomationId("FlyoutScrollView");
        if (flyout is null || flyout.IsOffscreen)
        {
            Invoke(await TitleBarNavigationAsync());
            flyout = await fixture.WaitForElementAsync(window =>
                window.FindFirstDescendant(fixture.CF.ByAutomationId("FlyoutScrollView")), TimeSpan.FromSeconds(10));
        }
        flyout.Should().NotBeNull("the wide window docks the navigation pane");
        CaptureScreenshot("3923-debug-wide-before-wait.png");
        DumpPasukGeometry();
        await WaitForVisiblePasukAsync();
        CaptureScreenshot("3923-wide-docked.png");

        // At 900 logical dips the measured 300-wide pane would leave only 600
        // for the reader, so the pane must switch to overlay mode and close
        // instead of squeezing/clipping the carousel.
        await ResizeLogicalAsync(900, 720);
        (await WaitForFlyoutHiddenAsync()).Should().BeTrue("the narrow crossing releases the docked pane");
        (await WaitForSourceAsync()).Name.Should().Be(chapter);
        await WaitForVisiblePasukAsync();
        CaptureScreenshot("3923-narrow-after-breakpoint.png");

        await ResizeLogicalAsync(1100, 720);
        (await fixture.WaitForElementAsync(window =>
            window.FindFirstDescendant(fixture.CF.ByAutomationId("FlyoutScrollView")) is { IsOffscreen: false } visible ? visible : null,
            TimeSpan.FromSeconds(10))).Should().NotBeNull("widening restores the pinned pane chosen before the crossing");
        (await WaitForSourceAsync()).Name.Should().Be(chapter);
        await WaitForVisiblePasukAsync();
        DumpSourceGeometry((await WaitForSourceAsync()));
        CaptureScreenshot("3923-wide-restored.png");
    }

    // UIA sizes are physical pixels while the layout breakpoints are logical
    // dips — at 125%/150% display scaling a pixel size that should lock the
    // pane never crosses the breakpoint. Convert through the window's DPI.
    private async Task PrepareWindowAsync(double logicalWidth, double logicalHeight)
    {
        var deadline = DateTime.UtcNow.AddSeconds(30);
        while (true)
        {
            try
            {
                // The main-window UIA attach itself can stall while the app is
                // still booting, so the scale lookup stays inside the retried
                // operation rather than before it.
                var scale = WindowScale();
                fixture.MainWindow.Patterns.Transform.Pattern.Move(20, 20);
                fixture.MainWindow.Patterns.Transform.Pattern.Resize(logicalWidth * scale, logicalHeight * scale);
                fixture.MainWindow.Focus();
                return;
            }
            catch (Exception ex) when ((ex is System.Runtime.InteropServices.COMException || ex is InvalidOperationException || ex is TimeoutException) && DateTime.UtcNow < deadline)
            {
                await Task.Delay(200);
            }
        }
    }

    private async Task ResizeLogicalAsync(double logicalWidth, double logicalHeight)
    {
        var scale = WindowScale();
        fixture.MainWindow.Patterns.Transform.Pattern.Resize(logicalWidth * scale, logicalHeight * scale);
        await Task.Delay(300);
    }

    private double WindowScale()
    {
        var handle = new IntPtr(fixture.MainWindow.Properties.NativeWindowHandle.Value);
        return handle != IntPtr.Zero ? GetDpiForWindow(handle) / 96.0 : 1.0;
    }

    [System.Runtime.InteropServices.DllImport("user32.dll")]
    private static extern uint GetDpiForWindow(IntPtr hwnd);

    private async Task<bool> WaitForFlyoutHiddenAsync()
    {
        var deadline = DateTime.UtcNow.AddSeconds(10);
        while (DateTime.UtcNow < deadline)
        {
            if (fixture.MainWindow.FindFirstDescendant(fixture.CF.ByAutomationId("FlyoutScrollView")) is not { IsOffscreen: false })
            {
                return true;
            }
            await Task.Delay(100);
        }
        return false;
    }

    private async Task WaitForVisiblePasukAsync()
    {
        (await fixture.WaitForElementAsync(window =>
            window.FindAllDescendants(fixture.CF.ByAutomationId("PasukText"))
                .FirstOrDefault(HasCenterInsideWindow), TimeSpan.FromSeconds(30)))
            .Should().NotBeNull("the resized reader must realize its active chapter rather than staying blank");
    }

    private async Task<AutomationElement> WaitForSourceAsync()
    {
        var source = await fixture.WaitForElementAsync(window =>
            window.FindAllDescendants(fixture.CF.ByAutomationId("PerekSource"))
                .FirstOrDefault(IsUsableSource), TimeSpan.FromSeconds(30));
        if (source is null)
        {
            CaptureScreenshot("3923-source-timeout.png");
        }
        source.Should().NotBeNull("the perek reader must be active");
        return source!;
    }

    private bool IsUsableSource(AutomationElement element)
    {
        try
        {
            // UIA IsOffscreen is unreliable inside the virtualized/clipped
            // carousel: it can hide the centered chapter while its pixels are
            // correct. The active cell is the one whose center lies inside the
            // window; adjacent cells' centers remain outside even when a thin
            // bleeding edge intersects it.
            return !string.IsNullOrWhiteSpace(element.Name) && HasCenterInsideWindow(element);
        }
        catch (FlaUI.Core.Exceptions.PropertyNotSupportedException)
        {
            return false;
        }
    }

    private bool HasCenterInsideWindow(AutomationElement element)
    {
        try
        {
            var elementRect = element.BoundingRectangle;
            var windowRect = fixture.MainWindow.BoundingRectangle;
            if (elementRect.Width <= 0 || elementRect.Height <= 0)
            {
                return false;
            }
            var centerX = elementRect.Left + elementRect.Width / 2;
            var centerY = elementRect.Top + elementRect.Height / 2;
            return centerX >= windowRect.Left && centerX < windowRect.Right
                && centerY >= windowRect.Top && centerY < windowRect.Bottom;
        }
        catch (FlaUI.Core.Exceptions.PropertyNotSupportedException)
        {
            return false;
        }
        catch (System.Runtime.InteropServices.COMException)
        {
            return false;
        }
    }

    private async Task<AutomationElement> TitleBarNavigationAsync()
    {
        var navigation = await fixture.WaitForElementAsync(window =>
            window.FindFirstDescendant(fixture.CF.ByAutomationId("TitleBarNavigationButton")), TimeSpan.FromSeconds(10));
        navigation.Should().NotBeNull("Windows navigation lives in the title bar");
        return navigation!;
    }

    private void Invoke(AutomationElement element)
    {
        // Real pointer input like a user performs: the navigation overlay is a
        // light-dismiss surface, so a UIA Invoke with no foregrounded window or
        // pointer presence can close it the instant it opens.
        fixture.ActivateWindow();
        fixture.Click(element);
    }

    private void ScrollReaderDown(AutomationElement list)
    {
        // Real wheel input over the list — the same gesture a user performs.
        // The UIA scroll pattern is unreliable inside the virtualized carousel:
        // its element references go stale as containers re-realize across the
        // startup resize, while a wheel over live pixels always reaches the
        // active chapter.
        fixture.MainWindow.Focus();
        var bounds = list.BoundingRectangle;
        var point = new System.Drawing.Point(
            (int)(bounds.Left + bounds.Width / 2), (int)(bounds.Top + bounds.Height / 2));
        FlaUI.Core.Input.Mouse.MoveTo(point);
        for (var i = 0; i < 6; i++)
        {
            FlaUI.Core.Input.Mouse.Scroll(-4);
        }
    }

    private void DumpPasukGeometry()
    {
        Console.WriteLine("3923-GEOMETRY pasuk candidates:");
        foreach (var element in fixture.MainWindow.FindAllDescendants(fixture.CF.ByAutomationId("PasukText")).Take(12))
        {
            var rect = element.BoundingRectangle;
            Console.WriteLine(
                $"  name={(element.Name.Length > 24 ? element.Name[..24] : element.Name)} rect={rect.Left:0.##},{rect.Top:0.##},{rect.Right:0.##},{rect.Bottom:0.##} " +
                $"w={rect.Width:0.##} offscreen={element.IsOffscreen} centerInside={HasCenterInsideWindow(element)}");
        }
    }

    private void DumpSourceGeometry(AutomationElement source)
    {
        Console.WriteLine("3923-GEOMETRY source chain:");
        for (var node = (AutomationElement?)source; node is not null; node = node.Parent)
        {
            var rect = node.BoundingRectangle;
            string name;
            try
            {
                name = node.Name;
            }
            catch (FlaUI.Core.Exceptions.PropertyNotSupportedException)
            {
                name = "<unsupported>";
            }
            Console.WriteLine(
                $"  type={node.ControlType} id={node.Properties.AutomationId.ValueOrDefault} class={node.Properties.ClassName.ValueOrDefault} " +
                $"name={name} rect={rect.Left:0.##},{rect.Top:0.##},{rect.Right:0.##},{rect.Bottom:0.##} w={rect.Width:0.##}");
        }
    }

    private void CaptureScreenshot(string name)
    {
        var artifacts = Path.GetFullPath(Path.Join(AppContext.BaseDirectory, "..", "..", "..", "..", "..", ".artifacts"));
        Directory.CreateDirectory(artifacts);
        Capture.Element(fixture.MainWindow).ToFile(Path.Join(artifacts, name));
    }
}
