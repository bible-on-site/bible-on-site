using System.Runtime.InteropServices;
using BibleOnSite.Tests.E2E.Fixtures;
using FlaUI.Core.AutomationElements;
using FlaUI.Core.Capturing;
using FlaUI.Core.Definitions;
using FlaUI.Core.Input;
using FlaUI.Core.WindowsAPI;

namespace BibleOnSite.Tests.E2E.Pages;

/// <summary>Offline app instance with תיקון קוראים mode preset —
/// driving the mode through the reader menu is unreliable under UIA
/// (CarouselView leaves stale peers claiming the same AutomationIds), so
/// the suite presets the flags at launch instead.</summary>
public class TikkunModeFixture : AppFixture
{
    protected override bool RequiresApi => false;

    protected override IEnumerable<KeyValuePair<string, string>> LaunchEnvironment =>
        [new("BIBLE_E2E_TIKKUN", "1")];
}

[CollectionDefinition("Tikkun reader", DisableParallelization = true)]
public sealed class TikkunReaderCollection;


/// <summary>
/// Shared תיקון reader probes and pixel evidence helpers. Each concrete test
/// class owns a fresh app instance because Shell navigation keeps deep
/// reader state and native UIA peers alive long enough to contaminate later
/// tests in the same process.
/// </summary>
public abstract class TikkunFlowModeTestBase(TikkunModeFixture fixture)
{
    protected TikkunModeFixture Fixture => fixture;

    protected async Task ScrollTikkunToEndAsync(AutomationElement flow)
    {
        for (var attempt = 0; attempt < 14; attempt++)
        {
            if (TryReadProgressFraction(out var probe) && probe > 0.995)
            {
                return;
            }
            if (flow.Patterns.Scroll.TryGetPattern(out var scroll) && scroll.VerticallyScrollable.Value)
            {
                scroll.SetScrollPercent(-1, 100);
            }
            else
            {
                ScrollVertical(flow, ScrollAmount.LargeIncrement);
            }
            await Task.Delay(400, TestContext.Current.CancellationToken);
        }
    }

    /// <summary>
    /// Backs away only until the completion bit reopens. Stopping at that first
    /// transition leaves the tail close enough that fullscreen's larger
    /// unobstructed viewport exposes it again without another scroll.
    /// </summary>
    protected async Task<double> ScrollTikkunBackIntoDockedTailAsync(AutomationElement flow)
    {
        for (var gesture = 0; gesture < 18; gesture++)
        {
            ScrollVertical(flow, ScrollAmount.SmallDecrement).Should().BeTrue(
                "the תיקון scroll surface exposes its native scroll pattern");
            var settleDeadline = DateTime.UtcNow.AddSeconds(1.2);
            while (DateTime.UtcNow < settleDeadline)
            {
                if (TryReadProgressFraction(out var probe) && probe < 0.995)
                {
                    return probe;
                }
                await Task.Delay(80, TestContext.Current.CancellationToken);
            }
        }
        return ReadProgressFraction();
    }

    protected async Task<double> WaitForProgressAboveAsync(double threshold)
    {
        var deadline = DateTime.UtcNow.AddSeconds(15);
        while (DateTime.UtcNow < deadline)
        {
            if (TryReadProgressFraction(out var value) && value > threshold)
            {
                return value;
            }
            await Task.Delay(120, TestContext.Current.CancellationToken);
        }
        return ReadProgressFraction();
    }

    protected async Task ExitFullScreenIfNeededAsync()
    {
        try
        {
            var exitButton = fixture.MainWindow
                .FindAllDescendants(fixture.CF.ByAutomationId("ExitFullScreenButton"))
                .FirstOrDefault(element => !element.IsOffscreen);
            if (exitButton is null)
            {
                return;
            }
            fixture.ActivateWindow();
            Keyboard.Type(VirtualKeyShort.F11);
            await fixture.WaitForElementAsync(window =>
                window.FindAllDescendants(fixture.CF.ByAutomationId("ExitFullScreenButton"))
                    .All(element => element.IsOffscreen) ? window : null,
                TimeSpan.FromSeconds(5));
        }
        catch (COMException)
        {
            // A failing test may already have torn down the app peer; the next
            // test's fixture navigation is the authoritative recovery path.
        }
    }

    protected async Task<double> ScrollTikkunUntilProgressMovesAsync(
        AutomationElement flow, double baseline, ScrollAmount amount, bool downward)
    {
        const double epsilon = 0.0005;
        (await WaitForVerticalScrollableAsync(flow)).Should().BeTrue(
            "the repeated long chapter's exact flow height must make its scroll surface active");
        for (var gesture = 0; gesture < 4; gesture++)
        {
            ScrollVertical(flow, amount).Should().BeTrue(
                "the תיקון scroll surface exposes its native scroll pattern");
            var settleDeadline = DateTime.UtcNow.AddSeconds(1.2);
            while (DateTime.UtcNow < settleDeadline)
            {
                if (TryReadProgressFraction(out var probe) &&
                    (downward ? probe > baseline + epsilon : probe < baseline - epsilon))
                {
                    return probe;
                }
                await Task.Delay(100, TestContext.Current.CancellationToken);
            }
        }
        return ReadProgressFraction();
    }

    private static async Task<bool> WaitForVerticalScrollableAsync(AutomationElement element)
    {
        var deadline = DateTime.UtcNow.AddSeconds(5);
        while (DateTime.UtcNow < deadline)
        {
            if (element.Patterns.Scroll.TryGetPattern(out var scroll) && scroll.VerticallyScrollable.Value)
            {
                return true;
            }
            await Task.Delay(100, TestContext.Current.CancellationToken);
        }
        return false;
    }

    private static bool ScrollVertical(AutomationElement element, ScrollAmount amount)
    {
        if (!element.Patterns.Scroll.TryGetPattern(out var scroll) || !scroll.VerticallyScrollable.Value)
        {
            return false;
        }
        scroll.Scroll(ScrollAmount.NoAmount, amount);
        return true;
    }

    protected double ReadProgressFraction()
    {
        var element = FindVisibleProgressBar();
        element.Should().NotBeNull("the perek hairline stays visible in תיקון קוראים");
        var progress = element!.AsProgressBar();
        var range = progress.Maximum - progress.Minimum;
        range.Should().BeGreaterThan(0);
        return (progress.Value - progress.Minimum) / range;
    }

    private bool TryReadProgressFraction(out double fraction)
    {
        fraction = 0;
        try
        {
            var element = FindVisibleProgressBar();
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

    private AutomationElement? FindVisibleProgressBar()
    {
        try
        {
            return fixture.MainWindow.FindAllDescendants(fixture.CF.ByAutomationId("ReadingProgressBar"))
                .FirstOrDefault(element => !element.IsOffscreen);
        }
        catch (COMException)
        {
            return null;
        }
    }

    protected async Task OpenPushedReaderAsync()
    {
        var search = await fixture.WaitForVisibleAsync("PerekSource");
        search.Should().NotBeNull("the chapter source opens shared search");
        fixture.ActivateWindow();
        fixture.Invoke(search!);
        var input = await fixture.WaitForElementAsync(window =>
            window.FindAllDescendants(fixture.CF.ByAutomationId("PerekSearchInput"))
                .FirstOrDefault(element => !element.IsOffscreen && element.IsEnabled && RenderedAtCenter(element)));
        input.Should().NotBeNull();
        var inputBounds = input!.BoundingRectangle;
        fixture.ClickAt(new System.Drawing.Point(
            (int)(inputBounds.Left + inputBounds.Width / 2),
            (int)(inputBounds.Top + inputBounds.Height / 2)));
        // UIA3 can keep keyboard-focus state on WinUI's root pane even after
        // the entry's native focus event fires; the typed text reaching the
        // field is the honest activation proof this navigation needs.
        Keyboard.TypeSimultaneously(VirtualKeyShort.CONTROL, VirtualKeyShort.KEY_A);
        Keyboard.Type("בראשית 11");
        (await fixture.WaitForElementAsync(window =>
            window.FindAllDescendants(fixture.CF.ByAutomationId("PerekSearchInput"))
                .FirstOrDefault(element => element.AsTextBox().Text == "בראשית 11")))
            .Should().NotBeNull("the live search field receives the typed query");
        var result = await fixture.WaitForElementAsync(window =>
        {
            // Local chapter hits appear before the other search kinds finish
            // sorting the list. Select a settled row within the same deadline.
            var status = window.FindAllDescendants(fixture.CF.ByAutomationId("SearchStatus"))
                .FirstOrDefault(element => !element.IsOffscreen);
            if (status is null || !System.Text.RegularExpressions.Regex.IsMatch(status.Name, @"^\d+ תוצאות$"))
            {
                return null;
            }
            return window.FindAllDescendants(fixture.CF.ByAutomationId("SearchResultTitle").And(fixture.CF.ByName("בראשית יא")))
                .FirstOrDefault(element => !element.IsOffscreen && RenderedAtCenter(element));
        });
        result.Should().NotBeNull("the packaged chapter index must resolve the new reader target");
        var bounds = result!.BoundingRectangle;
        var target = new System.Drawing.Point((int)(bounds.Left + bounds.Width / 2),
            (int)(bounds.Top + bounds.Height / 2));
        // Use the point whose hit-test was verified, rather than the UIA
        // provider's independent clickable point on a templated result row.
        CaptureScreenshot("tikkun-search-before-push.png");
        fixture.ClickAt(target);
        var landed = await fixture.WaitForElementAsync(window =>
            window.FindAllDescendants(fixture.CF.ByAutomationId("PerekSource").And(fixture.CF.ByName("בראשית יא")))
                .FirstOrDefault(element => !element.IsOffscreen && RenderedAtCenter(element)));
        if (landed is null)
        {
            DumpTikkunDiagnostics("tikkun-push-failed.png");
        }
        landed.Should().NotBeNull("the pushed reader must honor its explicit target, not the startup preset");
    }

    /// <summary>Waits for the realized תיקון scroll view. The "tsy:" semantic
    protected Task<AutomationElement?> WaitForTikkunFlowAsync(TimeSpan timeout) =>
        WaitForTikkunFlowAsync(timeout, requireTapTarget: true);

    /// probe is an Android content-description channel — on Windows the live
    /// signal is a real bounding box plus the hit-test, which only the
    /// displayed page's ScrollViewer passes. Tests that do not tap the surface
    /// have no reason to require the tap point itself.</summary>
    protected async Task<AutomationElement?> WaitForTikkunFlowAsync(TimeSpan timeout, bool requireTapTarget)
    {
        var deadline = DateTime.UtcNow.Add(timeout);
        while (DateTime.UtcNow < deadline)
        {
            try
            {
                var window = fixture.MainWindow;
                // The pasuk list and the flow are bound to opposite mode flags, so
                // the realized mode is the pair of signals — a stale element can
                // fake presence, but a live list while the flow claims visibility
                // means the mode never actually flipped.
                // The loading overlay covers the carousel while a perek jump is in
                // flight — any flow found beneath it is stale. Its caption carries
                // no AutomationId; the label's text is its UIA Name.
                var loading = window
                    .FindAllDescendants(fixture.CF.ByName("מתחבר לפרק..."))
                    .Any(element => IsVisibleInTree(element));
                var pasukimVisible = !loading && window
                    .FindAllDescendants(fixture.CF.ByAutomationId("PasukimCollection"))
                    .Any(element => IsVisibleInTree(element)
                        && element.BoundingRectangle is { Height: > 200 }
                        && RenderedAtCenter(element));
                if (!loading && !pasukimVisible)
                {
                    var flow = window.FindAllDescendants(fixture.CF.ByAutomationId("TikkunScrollView"))
                        .FirstOrDefault(element => IsVisibleInTree(element)
                            && element.BoundingRectangle is { Height: > 200 });
                    if (flow != null && RenderedAtCenter(flow) &&
                        (!requireTapTarget || RenderedAtPoint(flow, FlowTapPoint(flow))))
                    {
                        // UIA state can claim a flow exists while the page is
                        // still covered by the load overlay — painted pixels in
                        // the element's own word band are the unfakeable check.
                        using var probe = Capture.Element(flow);
                        if (PaintedFraction(probe.Bitmap, WordBand(probe.Bitmap, fixture.WindowScale())) > 0.03)
                        {
                            var artifacts = Path.GetFullPath(Path.Join(AppContext.BaseDirectory, "..", "..", "..", "..", "..", ".artifacts"));
                            Directory.CreateDirectory(artifacts);
                            probe.ToFile(Path.Join(artifacts, "flow-probe.png"));
                            return flow;
                        }
                    }
                }
            }
            catch (Exception exception) when (HitTestDiagnostics.IsAutomationPropertyFailure(exception))
            {
                // Shell navigation tears down UIA peers while this probe walks
                // them. A failed property read proves nothing about the next
                // tree, so the wait samples that tree instead of dying here.
            }
            await Task.Delay(300, TestContext.Current.CancellationToken);
        }
        return null;
    }

    /// <summary>The tap recognizer sits on the drawable at the scroll
    /// content's top — the viewport's dead space below a short flow is not
    /// a tap target (and the custom canvas exposes no UIA element of its
    /// own). Home UX reserves the overlay toolbar's 72 logical dips as the
    /// flow content's top margin, so the original 40-dip probe must clear that
    /// inset as well; UIA points are physical pixels.</summary>
    protected System.Drawing.Point FlowTapPoint(AutomationElement element) =>
        new((int)(element.BoundingRectangle.Left + element.BoundingRectangle.Width / 2),
            (int)(element.BoundingRectangle.Top + 112 * fixture.WindowScale()));

    /// <summary>The element itself and every ancestor report on-screen and
    /// enabled. A hidden CarouselView page keeps its last bounds/state —
    /// including a stale IsOffscreen=false on the element — but the page
    /// root carries IsEnabled=false for the whole subtree (bound to
    /// IsOffscreenCarouselPage), so the chain walk catches peers UIA still
    /// enumerates with stale "live" state.</summary>
    private bool IsVisibleInTree(AutomationElement element)
    {
        for (var node = (AutomationElement?)element; node != null; node = node.Parent)
        {
            // The desktop root does not support IsOffscreen — missing means
            // treat as visible, not as an error.
            if ((node.Properties.IsOffscreen.TryGetValue(out var offscreen) && offscreen)
                || (node.Properties.IsEnabled.TryGetValue(out var enabled) && !enabled))
            {
                return false;
            }
        }
        return true;
    }

    /// <summary>Proves the element is what physically renders at its claimed
    /// bounds: UIA keeps removed elements enumerated with their last geometry
    /// and state, but a hit-test at the center lands on the real surface —
    /// the candidate is genuine only when it (or a child) answers FromPoint.
    /// </summary>
    private bool RenderedAtCenter(AutomationElement element) =>
        fixture.IsRenderedAtCenter(element);

    /// <summary>Same hit-test proof at an arbitrary point — the tap point
    /// is not the center, so the click must be gated on its own coverage.
    /// </summary>
    private bool RenderedAtPoint(AutomationElement element, System.Drawing.Point point) =>
        fixture.IsRenderedAtPoint(element, point);

    /// <summary>The flow's vertical scroll offset as UIA reports it — NaN when
    /// the element stopped exposing scroll state (collapsed, recycled). The
    /// -1 no-scroll sentinel and 0 both mean "resting at the top", so the
    /// sentinel is normalized away for comparison.</summary>
    protected static double ReadScrollPercent(AutomationElement element) =>
        element.Patterns.Scroll.TryGetPattern(out var scroll)
            ? Math.Max(0, scroll.VerticalScrollPercent)
            : double.NaN;

    /// <summary>The rows where the flow's words paint: below Home UX's
    /// 72-dip top inset and well above the bottom action bar that overlays the
    /// element's lower strip. Sampling the whole element lets either bar fake a
    /// painted flow — the band only counts rows real text covers. UIA capture
    /// pixels are physical, so the logical inset is scaled.</summary>
    private static System.Drawing.Rectangle WordBand(System.Drawing.Bitmap bitmap, double scale)
    {
        var top = (int)(80 * scale);
        var bottom = Math.Min((int)(232 * scale), bitmap.Height - (int)(60 * scale));
        return new(0, top, bitmap.Width, Math.Max(0, bottom - top));
    }

    /// <summary>Fraction of pixels meaningfully different from the region's
    /// dominant color. UIA state in this app can claim "visible" for surfaces
    /// the compositor is not painting (stale carousel peers, overlay-covered
    /// content), so rendered pixels are the only honest proof that words are
    /// on screen. A painted text flow is several percent non-background; a
    /// blank or spinner-covered region stays under ~2%.</summary>
    private static double PaintedFraction(System.Drawing.Bitmap bitmap, System.Drawing.Rectangle region)
    {
        var full = new System.Drawing.Rectangle(0, 0, bitmap.Width, bitmap.Height);
        var data = bitmap.LockBits(full, System.Drawing.Imaging.ImageLockMode.ReadOnly,
            System.Drawing.Imaging.PixelFormat.Format32bppArgb);
        try
        {
            var bytes = new byte[Math.Abs(data.Stride) * bitmap.Height];
            System.Runtime.InteropServices.Marshal.Copy(data.Scan0, bytes, 0, bytes.Length);
            var stride = Math.Abs(data.Stride);
            var counts = new Dictionary<uint, int>();
            for (var y = region.Top; y < region.Bottom; y += 2)
            {
                for (var x = region.Left; x < region.Right; x += 2)
                {
                    var px = BitConverter.ToUInt32(bytes, y * stride + x * 4);
                    counts[px] = counts.TryGetValue(px, out var c) ? c + 1 : 1;
                }
            }
            var dominant = counts.MaxBy(pair => pair.Value).Key;
            var sampled = (region.Height / 2) * (region.Width / 2);
            var dr = (dominant >> 16) & 0xFF;
            var dg = (dominant >> 8) & 0xFF;
            var db = dominant & 0xFF;
            var painted = 0;
            foreach (var pair in counts)
            {
                var pr = (pair.Key >> 16) & 0xFF;
                var pg = (pair.Key >> 8) & 0xFF;
                var pb = pair.Key & 0xFF;
                if (Math.Abs((int)pr - dr) + Math.Abs((int)pg - dg) + Math.Abs((int)pb - db) > 24)
                {
                    painted += pair.Value;
                }
            }
            return (double)painted / sampled;
        }
        finally
        {
            bitmap.UnlockBits(data);
        }
    }

    /// <summary>Polls until the word band shows directional mark-removal
    /// evidence — erased niqqud/taamim collapse onto the background color, so
    /// stripping produces many ink→background transitions and nearly none the
    /// other way. A bare "pixels changed" gate is not enough: a brightness/AA
    /// shift in the re-rendered frame produces exactly that without removing
    /// a single mark (#3265). Chrome outside the band is not the flow's
    /// repaint either.</summary>
    protected async Task<bool> WaitForRepaintAsync(AutomationElement element, System.Drawing.Bitmap before)
    {
        var deadline = DateTime.UtcNow.AddSeconds(10);
        while (DateTime.UtcNow < deadline)
        {
            using var current = Capture.Element(element);
            var (removed, added) = WordBandInkDelta(current.Bitmap, before, fixture.WindowScale());
            if (removed >= 40 && added == 0)
            {
                return true;
            }
            await Task.Delay(150);
        }
        return false;
    }

    /// <summary>Count of word-band pixels that left the ink side and reached
    /// the background — the structural signature of marks actually being
    /// erased rather than the frame just shifting intensity. The direction is
    /// read off the captured frame, not assumed: under a dark theme marks are
    /// bright ink erased to dark; under a light theme they are dark ink
    /// erased to light. Hidden niqqud dots are only a few px wide, so every
    /// pixel is compared (no sampling stride), and only a real crossing into
    /// background territory counts as erased so antialiasing shimmer on
    /// surviving glyphs cannot accumulate into a pass.</summary>
    private static (int Removed, int Added) WordBandInkDelta(
        System.Drawing.Bitmap after, System.Drawing.Bitmap before, double scale)
    {
        if (after.Width != before.Width || after.Height != before.Height)
        {
            return (0, 0);
        }
        var rect = new System.Drawing.Rectangle(0, 0, after.Width, after.Height);
        var dataA = after.LockBits(rect, System.Drawing.Imaging.ImageLockMode.ReadOnly,
            System.Drawing.Imaging.PixelFormat.Format32bppArgb);
        var dataB = before.LockBits(rect, System.Drawing.Imaging.ImageLockMode.ReadOnly,
            System.Drawing.Imaging.PixelFormat.Format32bppArgb);
        try
        {
            var bytesA = new byte[Math.Abs(dataA.Stride) * after.Height];
            var bytesB = new byte[Math.Abs(dataB.Stride) * before.Height];
            System.Runtime.InteropServices.Marshal.Copy(dataA.Scan0, bytesA, 0, bytesA.Length);
            System.Runtime.InteropServices.Marshal.Copy(dataB.Scan0, bytesB, 0, bytesB.Length);
            var stride = Math.Abs(dataA.Stride);
            var band = WordBand(after, scale);
            // Ink direction follows the captured background, not a theme
            // assumption: a dark band means bright marks erased to dark; a
            // light band means dark marks erased to light.
            var lumaSum = 0L;
            var lumaSamples = 0;
            for (var y = band.Top; y < band.Bottom; y += 2)
            {
                var row = y * stride;
                for (var x = band.Left; x < band.Right; x += 2)
                {
                    var px = row + x * 4;
                    lumaSum += (bytesB[px] + bytesB[px + 1] + bytesB[px + 2]) / 3;
                    lumaSamples++;
                }
            }
            var inkIsBright = lumaSum / Math.Max(1, lumaSamples) < 128;
            var removed = 0;
            var added = 0;
            for (var y = band.Top; y < band.Bottom; y++)
            {
                var row = y * stride;
                for (var x = band.Left; x < band.Right; x++)
                {
                    var px = row + x * 4;
                    var lumaBefore = (bytesB[px] + bytesB[px + 1] + bytesB[px + 2]) / 3;
                    var lumaAfter = (bytesA[px] + bytesA[px + 1] + bytesA[px + 2]) / 3;
                    if (inkIsBright
                        ? lumaBefore > 110 && lumaAfter < 70
                        : lumaBefore < 145 && lumaAfter > 185)
                    {
                        removed++;
                    }
                    else if (inkIsBright
                        ? lumaBefore < 70 && lumaAfter > 110
                        : lumaBefore > 185 && lumaAfter < 145)
                    {
                        added++;
                    }
                }
            }
            return (removed, added);
        }
        finally
        {
            after.UnlockBits(dataA);
            before.UnlockBits(dataB);
        }
    }

    /// <summary>Dumps every enumerated copy of the ambiguous elements with
    /// the state each ghost check reads — the tree says what the pixels
    /// cannot.</summary>
    protected void DumpTikkunDiagnostics(string capture)
    {
        CaptureScreenshot(capture);
        foreach (var id in new[] { "TikkunScrollView", "PasukimCollection", "ReaderMenuOverlay", "ReaderMenuButton",
            "PerekSource", "SearchResults", "SearchStatus" })
        {
            var elements = fixture.MainWindow.FindAllDescendants(fixture.CF.ByAutomationId(id));
            foreach (var element in elements)
            {
                var chain = new List<string>();
                for (var node = element.Parent; node != null; node = node.Parent)
                {
                    chain.Add($"{node.Properties.AutomationId.ValueOrDefault ?? node.ControlType.ToString()}(off={node.Properties.IsOffscreen.ValueOrDefault},en={node.Properties.IsEnabled.ValueOrDefault})");
                }
                Console.WriteLine($"{id}: off={element.IsOffscreen} en={element.IsEnabled} rect={element.BoundingRectangle} " +
                                  $"help='{element.Properties.HelpText.ValueOrDefault}' centerHit={RenderedAtCenter(element)} chain={string.Join(">", chain)}");
            }
        }
    }

    protected void CaptureScreenshot(string name)
    {
        var artifacts = Path.GetFullPath(Path.Join(AppContext.BaseDirectory, "..", "..", "..", "..", "..", ".artifacts"));
        Directory.CreateDirectory(artifacts);
        using var capture = Capture.Element(fixture.MainWindow);
        capture.ToFile(Path.Join(artifacts, name));
    }
}

/// <summary>
/// #2839: enabling תיקון קוראים (with שניים מקרא) swaps the pasuk list for the
/// continuous canvas flow. Captures the rendered flow — the 34-Hebrew-letter
/// line cap is a layout rule, so the frame is the device-level evidence.
/// </summary>
[Collection("Tikkun reader")]
public sealed class TikkunFlowModeTests(TikkunModeFixture fixture)
    : TikkunFlowModeTestBase(fixture), IClassFixture<TikkunModeFixture>
{
    [Fact]
    public async Task TikkunKorimMode_RendersTheContinuousFlow()
    {
        await Fixture.OpenChapterFromHomeAsync("בראשית 10", "בראשית י");
        var flow = await WaitForTikkunFlowAsync(TimeSpan.FromSeconds(30));
        if (flow == null)
        {
            DumpTikkunDiagnostics("flow-fail.png");
            Assert.Fail("תיקון קוראים must replace the pasuk list with the continuous flow");
            return;
        }

        // The canvas draws words, not UIA text — the capture is the checkable
        // artifact that lines honor the letter cap and stay intact.
        CaptureScreenshot("tikkun-linecap.png");

        // #3265: tapping the flow hides niqqud/taamim. The marked geometry is
        // the layout reference, so the scroll surface must stay put and only
        // the painted marks change — the second frame is the artifact. The
        // repaint is asynchronous, so wait for the flow's own word band to
        // differ before capturing (the canvas exposes no UIA text to poll).
        var offsetBefore = ReadScrollPercent(flow!);
        offsetBefore.Should().NotBe(double.NaN,
            "the flow's scroll surface must expose UIA scroll state");
        // The flow wait already proved the tap point answers FromPoint with
        // the live scroll view, so one click lands — re-tapping would mask
        // a genuinely dead surface.
        using var shownCapture = Capture.Element(flow!);
        Fixture.ActivateWindow();
        Fixture.ClickAt(FlowTapPoint(flow!));
        var repaintedInPlace = await WaitForRepaintAsync(flow!, shownCapture.Bitmap);
        if (!repaintedInPlace)
        {
            DumpTikkunDiagnostics("repaint-fail.png");
        }
        repaintedInPlace.Should().BeTrue("tapping the flow must repaint it in place with the marks hidden");

        // Geometry stability: the painted marks changed but the scroll
        // surface must not move a single dip.
        var repainted = await WaitForTikkunFlowAsync(TimeSpan.FromSeconds(15));
        repainted.Should().NotBeNull("the תיקון flow must stay in place across the marks toggle");
        ReadScrollPercent(repainted!).Should().Be(offsetBefore,
            "the marks toggle repaints in place — the scroll offset must not move");

        CaptureScreenshot("tikkun-marks-hidden.png");
    }
}

/// <summary>Native progress regression for the continuous scripture surface.</summary>
[Collection("Tikkun reader")]
public sealed class TikkunReadingProgressTests(TikkunModeFixture fixture)
    : TikkunFlowModeTestBase(fixture), IClassFixture<TikkunModeFixture>
{
    [Fact]
    public async Task TikkunKorimMode_KeepsScriptureReadingProgressLive()
    {
        await Fixture.OpenChapterFromHomeAsync("בראשית 10", "בראשית י");
        var flow = await WaitForTikkunFlowAsync(TimeSpan.FromSeconds(30), requireTapTarget: false);
        flow.Should().NotBeNull("the תיקון surface must be the realized reading surface");
        var initial = ReadProgressFraction();
        initial.Should().BeLessThan(0.5, "a long repeated chapter opens above its completion tail");
        CaptureScreenshot("2607-tikkun-progress-top.png");

        var advanced = await ScrollTikkunUntilProgressMovesAsync(
            flow!, initial, ScrollAmount.LargeIncrement, downward: true);
        advanced.Should().BeGreaterThan(initial,
            "the scripture axis is live on the continuous scripture surface — it must not freeze at the list's last value");
        CaptureScreenshot("2607-tikkun-progress-scrolled.png");

        var reversed = await ScrollTikkunUntilProgressMovesAsync(
            flow!, advanced, ScrollAmount.LargeDecrement, downward: false);
        reversed.Should().BeLessThan(advanced,
            "scrolling back re-measures the same axis rather than leaving a monotonic stale value");
        CaptureScreenshot("2607-tikkun-progress-scrolled-back.png");
    }
}

/// <summary>Native progress regression across the reader's fullscreen chrome change.</summary>
[Collection("Tikkun reader")]
public sealed class TikkunFullscreenProgressTests(TikkunModeFixture fixture)
    : TikkunFlowModeTestBase(fixture), IClassFixture<TikkunModeFixture>
{
    [Fact]
    public async Task TikkunKorimMode_RemeasuresCompletionWhenFullscreenHidesTheDock()
    {
        await Fixture.OpenChapterFromHomeAsync("בראשית 10", "בראשית י");
        var flow = await WaitForTikkunFlowAsync(TimeSpan.FromSeconds(30), requireTapTarget: false);
        flow.Should().NotBeNull("the תיקון surface must be the realized reading surface");

        await ScrollTikkunToEndAsync(flow!);
        ReadProgressFraction().Should().BeGreaterThan(0.995,
            "the continuous flow completes at its visible reading tail");
        CaptureScreenshot("2607-tikkun-progress-bottom.png");

        var occluded = await ScrollTikkunBackIntoDockedTailAsync(flow!);
        occluded.Should().BeLessThan(0.995,
            "backing away from the tail puts the flow end under the visible dock");
        CaptureScreenshot("2607-tikkun-progress-tail-under-dock.png");

        try
        {
            Fixture.ActivateWindow();
            Keyboard.Type(VirtualKeyShort.F11);
            (await Fixture.WaitForVisibleAsync("ExitFullScreenButton")).Should().NotBeNull(
                "F11 enters the reader's fullscreen presentation");
            var fullscreen = await WaitForProgressAboveAsync(0.995);
            fullscreen.Should().BeGreaterThan(0.995,
                "hiding the dock exposes the same flow tail and completes the axis without another scroll");
            CaptureScreenshot("2607-tikkun-progress-fullscreen-completion.png");
        }
        finally
        {
            await ExitFullScreenIfNeededAsync();
        }
    }
}

/// <summary>The pushed-reader regression runs in a fresh process so its deep
/// Shell stack cannot slow or poison the root-reader progress tests.</summary>
[Collection("Tikkun reader")]
public sealed class TikkunPushedReaderTests(TikkunModeFixture fixture)
    : TikkunFlowModeTestBase(fixture), IClassFixture<TikkunModeFixture>
{
    [Fact]
    public async Task TikkunKorimMode_RepaintsInAPushedReader()
    {
        await Fixture.OpenChapterFromHomeAsync("בראשית 10", "בראשית י");
        var initial = await WaitForTikkunFlowAsync(TimeSpan.FromSeconds(30));
        initial.Should().NotBeNull("the root reader must realize its continuous תיקון flow first");
        // Search opens a new PerekPage through the real Shell push path.
        // The recovery must work there too, after navigation and native layout.
        await OpenPushedReaderAsync();
        var pushed = await WaitForTikkunFlowAsync(TimeSpan.FromSeconds(30));
        pushed.Should().NotBeNull("a pushed reader must realize its current carousel item");
        var pushedOffset = ReadScrollPercent(pushed!);
        using var pushedShown = Capture.Element(pushed!);
        CaptureScreenshot("tikkun-pushed-shown.png");
        Fixture.ActivateWindow();
        Fixture.ClickAt(FlowTapPoint(pushed!));
        (await WaitForRepaintAsync(pushed!, pushedShown.Bitmap)).Should().BeTrue(
            "the pushed reader must remove marks without adding ink from moving letters");
        ReadScrollPercent(pushed!).Should().Be(pushedOffset);
        CaptureScreenshot("tikkun-pushed-hidden.png");
    }
}
