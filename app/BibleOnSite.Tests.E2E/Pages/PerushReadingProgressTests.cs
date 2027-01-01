using System.Runtime.InteropServices;
using BibleOnSite.Tests.E2E.Fixtures;
using FlaUI.Core.Capturing;
using FlaUI.Core.Definitions;

namespace BibleOnSite.Tests.E2E.Pages;

/// <summary>Offline app instance for the real packaged commentary metrics.</summary>
public sealed class PerushReadingProgressFixture : AppFixture
{
    protected override bool RequiresApi => false;
}

[CollectionDefinition("Perush reading progress", DisableParallelization = true)]
public sealed class PerushReadingProgressCollection : ICollectionFixture<PerushReadingProgressFixture>;

/// <summary>
/// Native reading progress over the packaged note metrics (issue #2607). The
/// first pasuk of בראשית א carries 727 of Ibn Ezra's 2,366 stored words, so
/// commentary progress must move inside that tall block while the scripture
/// axis remains anchored at pasuk granularity.
/// </summary>
[Collection("Perush reading progress")]
public sealed class PerushReadingProgressTests(PerushReadingProgressFixture fixture)
{
    [Fact]
    public async Task InlinePerushProgress_AdvancesInsideTheAnchorPasukWithoutMovingThePerekAxis()
    {
        await fixture.OpenChapterFromHomeAsync("בראשית 1", "בראשית א");
        (await fixture.WaitForRealizedPasukAsync()).Should().NotBeNull(
            "the selected chapter reaches its first realized pasuk");
        var list = await WaitForActiveListAsync();
        FirstVisiblePasuk()?.Name.Should().StartWith("א ", "the chapter opens at its first pasuk");
        CaptureScreenshot("2607-before-perush-progress.png");
        FindVisibleProgressBar("PerushReadingProgressBar").Should().BeNull(
            "no commentary axis exists before a perush is selected");

        var toggle = await fixture.WaitForVisibleAsync("PerushimChevronButton");
        toggle.Should().NotBeNull("the reader exposes the perushim sheet");
        fixture.Invoke(toggle!);
        (await fixture.WaitForVisibleAsync("PerushimContentViewport")).Should().NotBeNull(
            "the perushim sheet opens");

        // Ibn Ezra sits below the realized rows of the virtualized picker, so
        // the sheet's own name filter brings his row into view deterministically.
        var searchHost = await fixture.WaitForVisibleAsync("PerushNameSearch");
        searchHost.Should().NotBeNull("the sheet exposes perush search");
        var edit = searchHost!.FindFirstDescendant(fixture.CF.ByControlType(ControlType.Edit));
        edit.Should().NotBeNull("the search bar hosts a text box");
        // UIA value injection drives the same TextChanged binding path as
        // typing, without depending on the foreground desktop the wheel
        // gestures below legitimately need.
        if (edit!.Patterns.Value.TryGetPattern(out var valuePattern))
        {
            valuePattern.SetValue("אבן עזרא");
        }
        else
        {
            fixture.ActivateWindow();
            fixture.Click(edit);
            FlaUI.Core.Input.Keyboard.Type("אבן עזרא");
        }

        var ibnEzra = await fixture.WaitForElementAsync(window => window
            .FindAllDescendants(fixture.CF.ByName("אבן עזרא"))
            .FirstOrDefault(element => !element.IsOffscreen), TimeSpan.FromSeconds(10));
        ibnEzra.Should().NotBeNull("the packaged catalog lists Ibn Ezra for the Torah reader");
        CaptureScreenshot("2607-perush-sheet-estimates.png");
        ActivateRow(ibnEzra!);
        (await fixture.WaitForElementAsync(window => window
                .FindAllDescendants(fixture.CF.ByAutomationId("PerushimSelectionStatus"))
                .FirstOrDefault(element => !element.IsOffscreen && element.Name.Contains("נבחרו 1")),
                TimeSpan.FromSeconds(10))).Should().NotBeNull(
            "activating the row checks Ibn Ezra");

        fixture.Invoke(toggle!);
        (await fixture.WaitForElementAsync(window =>
            window.FindAllDescendants(fixture.CF.ByAutomationId("PerushimContentViewport"))
                .All(element => element.IsOffscreen) ? window : null,
            TimeSpan.FromSeconds(10))).Should().NotBeNull("the sheet closes back to the reader");
        (await fixture.WaitForVisibleAsync("InlinePerushName")).Should().NotBeNull(
            "selecting the row renders Ibn Ezra inline");
        var inlineReadingTime = await fixture.WaitForVisibleAsync("InlinePerushReadingTimeBadge");
        inlineReadingTime.Should().NotBeNull(
            "the rendered inline perush carries the packaged metric's estimate, not only the picker row");
        inlineReadingTime!.Name.Should().Be("זמן קריאה משוער: 11 דקות",
            "the visible badge is Ibn Ezra's stored per-perek estimate, not the chapter or another perush metric");

        var perushBar = await fixture.WaitForVisibleAsync("PerushReadingProgressBar");
        perushBar.Should().NotBeNull(
            "the selected perush's complete stored metric enables the commentary hairline");
        var initialPerek = ReadProgressFraction("ReadingProgressBar");
        var initialPerush = ReadProgressFraction("PerushReadingProgressBar");
        initialPerush.Should().BeInRange(0, 0.02,
            "the reader is still at the top of the first commentary block");
        CaptureScreenshot("2607-perush-progress-top.png");

        // One small increment at a time: Ibn Ezra's first-pasuk block is
        // hundreds of pixels tall, so the first scroll steps must interpolate
        // inside the anchor row long before the scripture axis can move. The
        // scroll pattern drives the same native ScrollViewer geometry the
        // measurement reads, without the foreground desktop physical input
        // needs (wheel routing itself is covered by PerekWheelNavigationTests).
        var movedInside = false;
        var leftFirstPasuk = false;
        for (var gesture = 0; gesture < 24 && !movedInside && !leftFirstPasuk; gesture++)
        {
            ScrollDown(list, ScrollAmount.SmallIncrement).Should().BeTrue(
                "the reader list exposes a scrollable UIA surface");
            var settleDeadline = DateTime.UtcNow.AddSeconds(1.5);
            while (DateTime.UtcNow < settleDeadline)
            {
                if (TryReadProgressFraction("PerushReadingProgressBar", out var probe) &&
                    probe > initialPerush + 0.003)
                {
                    movedInside = true;
                    break;
                }
                // The scripture axis is quantized at pasuk granularity, so any
                // movement on it means the anchor row itself advanced past
                // pasuk 1 — the tall commentary block no longer intersects the
                // viewport top. Pasuk-text geometry cannot observe that: the
                // text scrolls away long before the row's commentary ends.
                if (TryReadProgressFraction("ReadingProgressBar", out var perekProbe) &&
                    perekProbe > initialPerek + 0.0001)
                {
                    leftFirstPasuk = true;
                    break;
                }
                await Task.Delay(100, TestContext.Current.CancellationToken);
            }
        }
        movedInside.Should().BeTrue(
            "wheel gestures inside the 727-word first-pasuk block interpolate the commentary axis");
        leftFirstPasuk.Should().BeFalse(
            "interpolation happens before the scroll can leave the tall first pasuk row");
        var perushInsideFirstPasuk = ReadProgressFraction("PerushReadingProgressBar");
        var perekInsideFirstPasuk = ReadProgressFraction("ReadingProgressBar");
        perushInsideFirstPasuk.Should().BeGreaterThan(initialPerush + 0.003,
            "the measured HtmlView block interpolates inside the anchor pasuk");
        perekInsideFirstPasuk.Should().Be(initialPerek,
            "canonical scripture is counted once at pasuk granularity — commentary height must not move that axis");
        CaptureScreenshot("2607-perush-progress-inside-first-pasuk.png");

        await ScrollPastFirstPasukAsync(list, initialPerek);
        var perekPastFirstPasuk = ReadProgressFraction("ReadingProgressBar");
        var perushPastFirstPasuk = ReadProgressFraction("PerushReadingProgressBar");
        perekPastFirstPasuk.Should().BeGreaterThan(initialPerek,
            "leaving the first pasuk advances the stored pasuk axis");
        perushPastFirstPasuk.Should().BeGreaterThan(perekPastFirstPasuk,
            "Ibn Ezra's long first-pasuk notes are weighted independently of the shorter scripture pasuk");
        CaptureScreenshot("2607-perush-progress-second-pasuk.png");

        await ScrollToEndAsync(list);
        var finalPerush = await WaitForProgressAboveAsync("PerushReadingProgressBar", 0.995);
        var finalPerek = await WaitForProgressAboveAsync("ReadingProgressBar", 0.995);
        finalPerush.Should().BeGreaterThan(0.995, "the visible content tail completes the commentary axis");
        finalPerek.Should().BeGreaterThan(0.995, "the same tail completion rule still governs the perek axis");
        CaptureScreenshot("2607-perush-progress-bottom.png");

        // The automation tree reports logical progress values even when nothing
        // paints, so the hairlines must be verified as pixels, not only as
        // progress values. At the completed tail both fills cover their whole
        // element.
        await AssertBarFillPaintsAsync("ReadingProgressBar", "2607-perek-bar-element.png");
        await AssertBarFillPaintsAsync("PerushReadingProgressBar", "2607-perush-bar-element.png");
        // Window evidence of the completed state, taken only after the pixel
        // assertions confirm both native fill animations finished painting —
        // an earlier window frame legitimately catches a partial-width fill.
        CaptureScreenshot("2607-perush-progress-bottom-settled.png");

        // Regression coverage for the overlay boundary: walking one small step
        // back from the tail puts the realized final row's end under the dock.
        // Fullscreen hides that overlay without relayout, so completion must be
        // re-measured then rather than waiting for another scroll gesture.
        var occludedPerek = await ScrollBackIntoDockedTailAsync(list);
        occludedPerek.Should().BeLessThan(0.995,
            "scrolling back from the tail hides the final row's end behind the visible dock");
        var occludedPerush = ReadProgressFraction("PerushReadingProgressBar");
        occludedPerush.Should().BeLessThan(0.995,
            "the commentary axis shares the same final-row completion boundary");
        CaptureScreenshot("2607-perush-progress-tail-under-dock.png");

        fixture.ActivateWindow();
        FlaUI.Core.Input.Keyboard.Type(FlaUI.Core.WindowsAPI.VirtualKeyShort.F11);
        (await fixture.WaitForVisibleAsync("ExitFullScreenButton")).Should().NotBeNull(
            "F11 enters the reader's fullscreen presentation");
        var fullscreenPerek = await WaitForProgressAboveAsync("ReadingProgressBar", 0.995);
        var fullscreenPerush = await WaitForProgressAboveAsync("PerushReadingProgressBar", 0.995);
        fullscreenPerek.Should().BeGreaterThan(0.995,
            "hiding the dock exposes the already realized final row and completes the perek axis without another scroll");
        fullscreenPerush.Should().BeGreaterThan(0.995,
            "the same re-measurement completes the commentary axis");
        CaptureScreenshot("2607-perush-progress-fullscreen-completion.png");
    }

    /// <summary>
    /// Captures one hairline element and requires a dominant share of its
    /// pixels to be a saturated fill blue (both themes use one); a uniform
    /// background-colored capture means the fill is not painting at all. The
    /// native control animates the determinate fill after the value property
    /// settles, so the capture polls the painted frame rather than sampling
    /// one possibly pre-animation instant.
    /// </summary>
    private async Task AssertBarFillPaintsAsync(string automationId, string captureName)
    {
        var element = FindVisibleProgressBar(automationId);
        element.Should().NotBeNull($"the {automationId} element exists for the fill capture");
        var artifacts = Path.GetFullPath(Path.Join(AppContext.BaseDirectory, "..", "..", "..", "..", "..", ".artifacts"));
        Directory.CreateDirectory(artifacts);

        var fillShare = 0.0;
        var deadline = DateTime.UtcNow.AddSeconds(4);
        while (DateTime.UtcNow < deadline)
        {
            using var capture = Capture.Element(element!);
            fillShare = BlueFillShare(capture.Bitmap);
            if (fillShare > 0.4)
            {
                capture.ToFile(Path.Join(artifacts, captureName));
                break;
            }
            await Task.Delay(150, TestContext.Current.CancellationToken);
        }
        fillShare.Should().BeGreaterThan(0.4,
            "a completed hairline paints its fill across the element — a background-colored capture means the fill never reaches the screen");
    }

    private static double BlueFillShare(System.Drawing.Bitmap bitmap)
    {
        var blue = 0;
        var total = 0;
        for (var x = 0; x < bitmap.Width; x += 2)
        {
            for (var y = 0; y < bitmap.Height; y++)
            {
                total++;
                var pixel = bitmap.GetPixel(x, y);
                if (pixel.B > pixel.R + 40 && pixel.B > pixel.G + 20)
                {
                    blue++;
                }
            }
        }
        return total == 0 ? 0 : (double)blue / total;
    }

    private async Task<AutomationElement> WaitForActiveListAsync()
    {
        var list = await fixture.WaitForElementAsync(window => window
            .FindAllDescendants(fixture.CF.ByAutomationId("PasukimCollection"))
            .FirstOrDefault(fixture.HasCenterInsideWindow), TimeSpan.FromSeconds(15));
        list.Should().NotBeNull("the active reader's pasuk list is centered in the window");
        return list!;
    }

    /// <summary>
    /// Rows in the virtualized picker expose an invocable native button only
    /// through the parent chain; where no peer implements invoke, a real
    /// pointer click on the row content toggles the same activation.
    /// </summary>
    private void ActivateRow(AutomationElement content)
    {
        for (var node = content; node is not null && node.ControlType != ControlType.Window; node = node.Parent)
        {
            if (node.Patterns.Invoke.TryGetPattern(out var invoke))
            {
                invoke.Invoke();
                return;
            }
        }
        fixture.ActivateWindow();
        fixture.Click(content);
    }

    private AutomationElement? FindVisibleProgressBar(string automationId)
    {
        try
        {
            return fixture.MainWindow.FindAllDescendants(fixture.CF.ByAutomationId(automationId))
                .FirstOrDefault(element => !element.IsOffscreen);
        }
        catch (COMException)
        {
            // A virtualized WinUI peer can disappear while UIA reads it.
            return null;
        }
    }

    private double ReadProgressFraction(string automationId)
    {
        var element = FindVisibleProgressBar(automationId);
        element.Should().NotBeNull($"the {automationId} automation surface is visible");
        var progress = element!.AsProgressBar();
        var range = progress.Maximum - progress.Minimum;
        range.Should().BeGreaterThan(0);
        return (progress.Value - progress.Minimum) / range;
    }

    private bool TryReadProgressFraction(string automationId, out double fraction)
    {
        fraction = 0;
        try
        {
            var element = FindVisibleProgressBar(automationId);
            if (element is null)
            {
                return false;
            }
            var progress = element.AsProgressBar();
            var range = progress.Maximum - progress.Minimum;
            if (range <= 0)
            {
                return false;
            }
            fraction = (progress.Value - progress.Minimum) / range;
            return true;
        }
        catch (COMException)
        {
            return false;
        }
    }

    private async Task<double> WaitForProgressAboveAsync(string automationId, double threshold)
    {
        var deadline = DateTime.UtcNow.AddSeconds(15);
        while (DateTime.UtcNow < deadline)
        {
            if (TryReadProgressFraction(automationId, out var value) && value > threshold)
            {
                return value;
            }
            await Task.Delay(120, TestContext.Current.CancellationToken);
        }
        return ReadProgressFraction(automationId);
    }

    private AutomationElement? FirstVisiblePasuk() => fixture.MainWindow
        .FindAllDescendants(fixture.CF.ByAutomationId("PasukText"))
        .Where(element => !string.IsNullOrWhiteSpace(element.Name) && fixture.HasCenterInsideWindow(element))
        .OrderBy(element => element.BoundingRectangle.Top)
        .ThenBy(element => element.BoundingRectangle.Left)
        .FirstOrDefault();

    private static bool ScrollDown(AutomationElement list, ScrollAmount amount) => ScrollVertical(list, amount);

    private static bool ScrollUp(AutomationElement list, ScrollAmount amount) => ScrollVertical(list, amount);

    private static bool ScrollVertical(AutomationElement list, ScrollAmount amount)
    {
        if (!list.Patterns.Scroll.TryGetPattern(out var scroll) || !scroll.VerticallyScrollable.Value)
        {
            return false;
        }
        scroll.Scroll(ScrollAmount.NoAmount, amount);
        return true;
    }

    /// <summary>
    /// Backs away from the completed tail only until the quantized scripture
    /// axis reopens. Stopping at that first transition leaves the final row's
    /// end just below the dock boundary — still inside the unobstructed
    /// viewport that fullscreen exposes, which is exactly the regression case.
    /// </summary>
    private async Task<double> ScrollBackIntoDockedTailAsync(AutomationElement list)
    {
        for (var gesture = 0; gesture < 18; gesture++)
        {
            ScrollUp(list, ScrollAmount.SmallDecrement).Should().BeTrue(
                "the reader list exposes a scrollable UIA surface");
            var settleDeadline = DateTime.UtcNow.AddSeconds(1.2);
            while (DateTime.UtcNow < settleDeadline)
            {
                if (TryReadProgressFraction("ReadingProgressBar", out var probe) && probe < 0.995)
                {
                    return probe;
                }
                await Task.Delay(80, TestContext.Current.CancellationToken);
            }
        }
        return ReadProgressFraction("ReadingProgressBar");
    }

    /// <summary>
    /// Ibn Ezra's first-pasuk row is roughly two viewports tall, and its pasuk
    /// text scrolls away long before the commentary block ends — so no pasuk-text
    /// geometry can observe the anchor row. The quantized scripture axis can:
    /// it stays at the baseline while pasuk 1's row intersects the viewport top
    /// and steps the moment the anchor advances. Scroll until that step appears.
    /// </summary>
    private async Task ScrollPastFirstPasukAsync(AutomationElement list, double baselinePerek)
    {
        for (var gesture = 0; gesture < 12; gesture++)
        {
            ScrollDown(list, ScrollAmount.LargeIncrement);
            var settleDeadline = DateTime.UtcNow.AddSeconds(1.2);
            while (DateTime.UtcNow < settleDeadline)
            {
                if (TryReadProgressFraction("ReadingProgressBar", out var probe) &&
                    probe > baselinePerek + 0.0001)
                {
                    return;
                }
                await Task.Delay(100, TestContext.Current.CancellationToken);
            }
        }
    }

    /// <summary>
    /// A virtualized list's scrollable extent grows as rows realize, so one
    /// jump to 100% lands mid-list; the jump must be re-applied as the extent
    /// settles. The completed scripture axis is the arrival signal: only the
    /// visible content tail completes it.
    /// </summary>
    private async Task ScrollToEndAsync(AutomationElement list)
    {
        for (var attempt = 0; attempt < 14; attempt++)
        {
            if (TryReadProgressFraction("ReadingProgressBar", out var probe) && probe > 0.995)
            {
                return;
            }
            if (list.Patterns.Scroll.TryGetPattern(out var scroll) && scroll.VerticallyScrollable.Value)
            {
                scroll.SetScrollPercent(-1, 100);
            }
            else
            {
                ScrollDown(list, ScrollAmount.LargeIncrement);
            }
            await Task.Delay(400, TestContext.Current.CancellationToken);
        }
    }

    private void CaptureScreenshot(string name)
    {
        var artifacts = Path.GetFullPath(Path.Join(AppContext.BaseDirectory, "..", "..", "..", "..", "..", ".artifacts"));
        Directory.CreateDirectory(artifacts);
        using var capture = Capture.Element(fixture.MainWindow);
        capture.ToFile(Path.Join(artifacts, name));
    }
}
