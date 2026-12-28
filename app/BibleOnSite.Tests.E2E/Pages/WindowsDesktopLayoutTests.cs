using System.Text.Json;
using BibleOnSite.Tests.E2E.Fixtures;
using BibleOnSite.Tests.E2E.Navigation;
using FlaUI.Core.AutomationElements;
using FlaUI.Core.Capturing;
using FlaUI.Core.Input;
using FlaUI.Core.WindowsAPI;

namespace BibleOnSite.Tests.E2E.Pages;

/// <summary>
/// #2766 Windows desktop evidence for the repository-wide platform-token audit:
/// representative reader chrome, scripture content, and generic preference
/// content must use their authored caps instead of stretching across a wide
/// monitor when the WinUI OnPlatform values are live.
/// </summary>
[Collection("Offline reader")]
public sealed class WindowsDesktopLayoutTests(OfflineReaderFixture fixture)
{
    private const double ReaderColumnMaxWidth = 920;
    private const double ReaderBarMaxWidth = 560;
    private const double ContentColumnMaxWidth = 960;

    [Fact]
    public async Task WideWindows_UseTheAuthoredDesktopCaps()
    {
        await fixture.OpenHomeAsync();
        var scale = fixture.WindowScale();
        var desktopLogicalWidth = fixture.Automation.GetDesktop().BoundingRectangle.Width / scale;
        var wideTarget = Math.Min(1320, desktopLogicalWidth - 60);
        wideTarget.Should().BeGreaterThan(1100,
            "the desktop evidence must exceed every authored width cap");
        await fixture.ResizeLogicalAsync(wideTarget, 840);
        fixture.MoveWindowAsideForNativeInput();

        await fixture.OpenDailyPerekAsync();
        var readingColumn = await WaitForVisibleLayoutElementAsync("PerekReadingColumn");
        var bottomBar = await WaitForVisibleLayoutElementAsync("ReaderBottomBarSurface");
        var readerWindow = fixture.MainWindow.BoundingRectangle;
        CaptureScreenshot("2766-platform-reader-wide.png");
        var readerMeasurements = new Dictionary<string, MeasuredElement>
        {
            ["readingColumn"] = Measure(readingColumn, scale),
            ["bottomBar"] = Measure(bottomBar, scale),
        };
        WriteMeasurements("2766-platform-reader-wide-measurements.json", scale, readerWindow, readerMeasurements);

        await fixture.OpenHomeAsync();
        await fixture.OpenHomeTileAsync("HomePreferences");
        var preferencesColumn = await WaitForVisibleLayoutElementAsync("PreferencesContentColumn");
        var preferencesWindow = fixture.MainWindow.BoundingRectangle;
        CaptureScreenshot("2766-platform-preferences-wide.png");
        WriteMeasurements("2766-platform-preferences-wide-measurements.json", scale, preferencesWindow,
            new Dictionary<string, MeasuredElement>
            {
                ["preferencesColumn"] = Measure(preferencesColumn, scale),
            });

        AssertCappedAndCentered(readerMeasurements["readingColumn"], readerWindow, scale, ReaderColumnMaxWidth, "reader column");
        AssertCappedAndCentered(readerMeasurements["bottomBar"], readerWindow, scale, ReaderBarMaxWidth, "reader bottom bar");
        AssertCappedAndCentered(Measure(preferencesColumn, scale), preferencesWindow, scale, ContentColumnMaxWidth, "preferences column");
    }

    [Fact]
    public async Task WideWindows_ArticlesOpenAsRtlCompanionSpread_AndNarrowWindowsCollapse()
    {
        await fixture.OpenHomeAsync();
        var scale = fixture.WindowScale();
        var desktopLogicalWidth = fixture.Automation.GetDesktop().BoundingRectangle.Width / scale;
        var wideTarget = Math.Min(1320, desktopLogicalWidth - 60);
        wideTarget.Should().BeGreaterThan(1100,
            "the spread evidence must exceed the 1076-dip adaptive breakpoint");
        await fixture.ResizeLogicalAsync(wideTarget, 840);
        fixture.MoveWindowAsideForNativeInput();

        await fixture.OpenDailyPerekAsync();
        await InvokeButtonAsync("ReadingTabButton");
        await WaitForVisibleLayoutElementAsync("PerekReadingColumn");
        CaptureScreenshot("4266-spread-scripture-mode.png");

        await InvokeButtonAsync("ArticlesButton");
        var articles = await WaitForVisibleLayoutElementAsync("ReaderArticlesView");
        var reading = await WaitForVisibleLayoutElementAsync("PerekReadingColumn");
        var bottomBar = await WaitForVisibleLayoutElementAsync("ReaderBottomBarSurface");
        var wideWindow = fixture.MainWindow.BoundingRectangle;
        CaptureScreenshot("4266-spread-wide.png");
        var wideMeasurements = new Dictionary<string, MeasuredElement>
        {
            ["articles"] = Measure(articles, scale),
            ["reading"] = Measure(reading, scale),
            ["bottomBar"] = Measure(bottomBar, scale),
        };
        WriteMeasurements("4266-spread-wide-measurements.json", scale, wideWindow, wideMeasurements);

        var wideArticles = wideMeasurements["articles"];
        var wideReading = wideMeasurements["reading"];
        var wideBottomBar = wideMeasurements["bottomBar"];
        wideArticles.Right.Should().BeLessThanOrEqualTo(wideReading.Left + 4,
            "the articles companion occupies the physical left lane while Hebrew scripture remains on the right");
        wideBottomBar.Left.Should().BeGreaterThanOrEqualTo(wideArticles.Right - 4,
            "the floating reader actions align to the scripture lane rather than covering the companion");
        wideBottomBar.Width.Should().BeGreaterThanOrEqualTo(ReaderBarMaxWidth - 4,
            "the self-capped dock keeps its full authored width and hit targets in the scripture lane");
        wideBottomBar.Width.Should().BeLessThanOrEqualTo(ReaderBarMaxWidth + 4);
        Math.Abs(Center(wideBottomBar) - Center(wideReading)).Should().BeLessThanOrEqualTo(12,
            "the floating reader actions remain centered under the scripture lane");

        await fixture.ResizeLogicalAsync(1000, 840);
        var narrowArticles = await WaitForVisibleLayoutElementAsync("ReaderArticlesView");
        var narrowReading = await FindVisibleLayoutElementAsync("PerekReadingColumn", TimeSpan.FromSeconds(3));
        var narrowWindow = fixture.MainWindow.BoundingRectangle;
        CaptureScreenshot("4266-spread-narrow.png");
        var narrowMeasurements = new Dictionary<string, MeasuredElement>
        {
            ["articles"] = Measure(narrowArticles, scale),
        };
        WriteMeasurements("4266-spread-narrow-measurements.json", scale, narrowWindow, narrowMeasurements);

        narrowReading.Should().BeNull("narrow windows keep the existing single-pane articles/text swap");
        narrowMeasurements["articles"].Width.Should().BeGreaterThan(wideArticles.Width + 200,
            "collapsing the spread returns the articles catalogue to the full narrow window");

        await fixture.ResizeLogicalAsync(wideTarget, 840);
        var restoredReading = await FindVisibleLayoutElementAsync("PerekReadingColumn", TimeSpan.FromSeconds(10));
        restoredReading.Should().NotBeNull(
            "widening the window restores the scripture lane without reloading the reader");
        (await FindVisibleLayoutElementAsync("ReaderArticlesView", TimeSpan.FromSeconds(10))).Should().NotBeNull(
            "widening the window restores the articles companion without losing its surface");
        var restoredBottomBar = await WaitForVisibleLayoutElementAsync("ReaderBottomBarSurface");
        var restoredBottomBarMeasurement = Measure(restoredBottomBar, scale);
        restoredBottomBarMeasurement.Width.Should().BeGreaterThanOrEqualTo(ReaderBarMaxWidth - 4,
            "resize restoration keeps the dock wide enough for its reading and articles hit targets");
        Math.Abs(Center(restoredBottomBarMeasurement) - Center(Measure(restoredReading!, scale))).Should().BeLessThanOrEqualTo(12,
            "resize restoration recenters the dock beneath the scripture lane");

        await InvokeButtonAsync("ReadingTabButton");
        await WaitForVisibleLayoutElementAsync("PerekReadingColumn");
    }

    [Fact]
    public async Task WideWindows_PerushimOpenAsDockedCompanion_AndNarrowWindowsRestoreBottomSheet()
    {
        await fixture.OpenHomeAsync();
        var scale = fixture.WindowScale();
        var desktopLogicalWidth = fixture.Automation.GetDesktop().BoundingRectangle.Width / scale;
        var wideTarget = Math.Min(1320, desktopLogicalWidth - 60);
        wideTarget.Should().BeGreaterThan(1100,
            "the perushim dock evidence must exceed the 1076-dip adaptive breakpoint");
        await fixture.ResizeLogicalAsync(wideTarget, 840);
        fixture.MoveWindowAsideForNativeInput();

        await fixture.OpenDailyPerekAsync();
        await WaitForVisibleLayoutElementAsync("PerekReadingColumn");
        await InvokeButtonAsync("PerushimChevronButton");
        var sheet = await WaitForVisibleLayoutElementAsync("PerushimContentViewport");
        await WaitForVisibleLayoutElementAsync("PerushimCloseButton");
        IsVisible(fixture.MainWindow, "PerushimDragGrip").Should().BeFalse("the docked pane has no drag grip");
        var reading = await WaitForVisibleLayoutElementAsync("PerekReadingColumn");
        var bottomBar = await WaitForVisibleLayoutElementAsync("ReaderBottomBarSurface");
        var wideWindow = fixture.MainWindow.BoundingRectangle;
        CaptureScreenshot("4266-perushim-dock-wide.png");
        var wideMeasurements = new Dictionary<string, MeasuredElement>
        {
            ["perushim"] = Measure(sheet, scale),
            ["reading"] = Measure(reading, scale),
            ["bottomBar"] = Measure(bottomBar, scale),
        };
        WriteMeasurements("4266-perushim-dock-wide-measurements.json", scale, wideWindow, wideMeasurements);

        var wideSheet = wideMeasurements["perushim"];
        var wideReading = wideMeasurements["reading"];
        wideSheet.Right.Should().BeLessThanOrEqualTo(wideReading.Left + 4,
            "the perushim companion docks in the physical left lane while Hebrew scripture remains on the right");
        wideSheet.Width.Should().BeInRange(356, 564,
            "the dock uses the same 360–560 dip companion width rule as the reading spread");
        wideSheet.Height.Should().BeGreaterThan(560,
            "a docked companion is a full-height pane rather than a bottom sheet");
        wideMeasurements["bottomBar"].Width.Should().BeGreaterThanOrEqualTo(ReaderBarMaxWidth - 4,
            "the docked selector does not compress the floating reader actions");
        Math.Abs(Center(wideMeasurements["bottomBar"]) - Center(wideReading)).Should().BeLessThanOrEqualTo(12,
            "the floating reader actions stay centered under scripture while perushim are docked");

        await fixture.ResizeLogicalAsync(1000, 840);
        var narrowSheetElement = await WaitForVisibleLayoutElementAsync("PerushimContentViewport");
        IsVisible(fixture.MainWindow, "PerushimCloseButton").Should().BeFalse("the bottom sheet uses its drag handle instead");
        var narrowWindow = fixture.MainWindow.BoundingRectangle;
        CaptureScreenshot("4266-perushim-sheet-narrow.png");
        var narrowMeasurements = new Dictionary<string, MeasuredElement>
        {
            ["perushim"] = Measure(narrowSheetElement, scale),
        };
        WriteMeasurements("4266-perushim-sheet-narrow-measurements.json", scale, narrowWindow, narrowMeasurements);

        var narrowSheet = narrowMeasurements["perushim"];
        narrowSheet.Width.Should().BeGreaterThan(wideSheet.Width + 150,
            "narrow windows restore the wider capped bottom sheet instead of squeezing it into the companion lane");
        narrowSheet.Height.Should().BeLessThan(wideSheet.Height - 150,
            "narrow windows restore the bottom sheet's partial height");

        await fixture.ResizeLogicalAsync(wideTarget, 840);
        var restoredSheet = await WaitForVisibleLayoutElementAsync("PerushimContentViewport");
        var restoredReading = await WaitForVisibleLayoutElementAsync("PerekReadingColumn");
        var restoredSheetMeasurement = Measure(restoredSheet, scale);
        var restoredReadingMeasurement = Measure(restoredReading, scale);
        restoredSheetMeasurement.Right.Should().BeLessThanOrEqualTo(restoredReadingMeasurement.Left + 4,
            "widening redocks the selector without closing it");
        restoredSheetMeasurement.Width.Should().BeInRange(356, 564);

        await InvokeButtonAsync("PerushimCloseButton");
        var closed = await fixture.WaitForElementAsync(
            window => !IsVisible(window, "PerushimContentViewport") ? window : null,
            TimeSpan.FromSeconds(5));
        closed.Should().NotBeNull("invoking the close button dismisses the docked selector");
    }

    private bool IsVisible(AutomationElement window, string automationId) =>
        window.FindAllDescendants(fixture.CF.ByAutomationId(automationId)).Any(element => !element.IsOffscreen);

    private async Task InvokeButtonAsync(string automationId)
    {
        var button = await fixture.WaitForElementAsync(
            window => window.FindAllDescendants(fixture.CF.ByAutomationId(automationId))
                .FirstOrDefault(candidate => !candidate.IsOffscreen && candidate.IsEnabled
                    && fixture.HasCenterInsideWindow(candidate) && fixture.IsRenderedAtCenter(candidate)),
            TimeSpan.FromSeconds(30));
        button.Should().NotBeNull($"{automationId} must be invocable on screen");
        fixture.Invoke(button!);
    }

    private async Task<AutomationElement?> FindVisibleLayoutElementAsync(string automationId, TimeSpan timeout) =>
        await fixture.WaitForElementAsync(
            window => window.FindAllDescendants(fixture.CF.ByAutomationId(automationId))
                .FirstOrDefault(candidate => !candidate.IsOffscreen && candidate.BoundingRectangle.Width > 0
                    && fixture.HasCenterInsideWindow(candidate) && fixture.IsRenderedAtCenter(candidate)),
            timeout);

    private async Task<AutomationElement> WaitForVisibleLayoutElementAsync(string automationId)
    {
        var element = await FindVisibleLayoutElementAsync(automationId, TimeSpan.FromSeconds(30));
        element.Should().NotBeNull($"{automationId} must be realized on screen");
        return element!;
    }

    private static double Center(MeasuredElement element) => element.Left + (element.Width / 2.0);

    private static void AssertCappedAndCentered(
        MeasuredElement element,
        System.Drawing.Rectangle window,
        double scale,
        double maxWidth,
        string subject)
    {
        element.Width.Should().BeGreaterThanOrEqualTo(maxWidth - 4,
            $"the {subject} must use its authored readable width instead of collapsing to its content minimum");
        element.Width.Should().BeLessThanOrEqualTo(maxWidth + 4,
            $"the {subject} must not stretch beyond the authored {maxWidth}-dip Windows cap");

        var elementCenter = element.Left + (element.Width / 2.0);
        var windowCenter = (window.Left / scale) + ((window.Width / scale) / 2.0);
        var centerDrift = Math.Abs(elementCenter - windowCenter);
        centerDrift.Should().BeLessThanOrEqualTo(12,
            $"the capped {subject} is centered in the desktop window rather than hugging either RTL edge");
    }

    private static MeasuredElement Measure(AutomationElement element, double scale)
    {
        var bounds = element.BoundingRectangle;
        return new MeasuredElement(
            bounds.Left / scale,
            bounds.Top / scale,
            bounds.Right / scale,
            bounds.Bottom / scale,
            bounds.Width / scale,
            bounds.Height / scale);
    }

    private sealed record MeasuredElement(double Left, double Top, double Right, double Bottom, double Width, double Height);

    private void CaptureScreenshot(string name)
    {
        fixture.RaiseWindowInZOrder();
        using var capture = Capture.Element(fixture.MainWindow);
        capture.ToFile(Path.Join(ArtifactsDirectory(), name));
    }

    private static void WriteMeasurements(
        string name,
        double scale,
        System.Drawing.Rectangle window,
        IReadOnlyDictionary<string, MeasuredElement> elements)
    {
        var payload = new
        {
            scale,
            window = new
            {
                left = window.Left / scale,
                top = window.Top / scale,
                right = window.Right / scale,
                bottom = window.Bottom / scale,
                width = window.Width / scale,
                height = window.Height / scale,
            },
            elements,
        };
        File.WriteAllText(Path.Join(ArtifactsDirectory(), name),
            JsonSerializer.Serialize(payload, new JsonSerializerOptions { WriteIndented = true }));
    }

    private static string ArtifactsDirectory()
    {
        var artifacts = Path.GetFullPath(Path.Join(AppContext.BaseDirectory, "..", "..", "..", "..", "..", ".artifacts"));
        Directory.CreateDirectory(artifacts);
        return artifacts;
    }
}

[Collection(nameof(LegacyNavigationCollection))]
public sealed class WindowsDesktopSidebarSpreadTests(LegacyNavigationFixture fixture)
{
    [Fact]
    public async Task PerushimDockDropoutAndFullscreenExit_KeepKeyboardFocusInTheReader()
    {
        (await fixture.WaitForRealizedPasukAsync()).Should().NotBeNull();
        var scale = fixture.WindowScale();
        var desktopWidth = fixture.Automation.GetDesktop().BoundingRectangle.Width / scale;
        var width = Math.Min(1600, desktopWidth - 60);
        await fixture.ResizeLogicalAsync(width, 840);
        fixture.MainWindow.Patterns.Transform.Pattern.Move(20, 20);
        if (Rendered(fixture.MainWindow, "FlyoutAlHaperek").Any()) { await ToggleSidebarAsync(); }

        await ClickAsync("PerushimChevronButton");
        const string closeId = "PerushimCloseButton";
        const string viewportId = "PerushimContentViewport";
        await FocusAsync(closeId);
        await fixture.ResizeLogicalAsync(1000, 840);
        await WaitForHiddenAsync(closeId);
        await WaitForRenderedAsync(viewportId);
        await AssertVisibleFocusAsync(closeId);

        await fixture.ResizeLogicalAsync(width, 840);
        await WaitForRenderedAsync(closeId);
        var beforeFullscreen = (await WaitForRenderedAsync(viewportId)).BoundingRectangle;
        Keyboard.Type(VirtualKeyShort.F11);
        const string exitId = "ExitFullScreenButton";
        await FocusAsync(exitId);
        var fullscreen = (await WaitForRenderedAsync(viewportId)).BoundingRectangle;
        ((double)fullscreen.Width).Should().BeApproximately(beforeFullscreen.Width, 4);
        Keyboard.Type(VirtualKeyShort.F11);
        await WaitForHiddenAsync(exitId);
        await WaitForRenderedAsync("PerushimChevronButton");
        await AssertVisibleFocusAsync(exitId);
        ((double)(await WaitForRenderedAsync(viewportId)).BoundingRectangle.Width).Should().BeApproximately(beforeFullscreen.Width, 4);

        await ClickAsync(closeId);
        await WaitForHiddenAsync(viewportId);
    }

    [Fact]
    public async Task TogglingDockedSidebar_CollapsesAndRestoresSpreadWithoutClippingThePerek()
    {
        (await fixture.WaitForRealizedPasukAsync()).Should().NotBeNull();
        var scale = fixture.WindowScale();
        var desktopWidth = fixture.Automation.GetDesktop().BoundingRectangle.Width / scale;
        var textScale = new global::Windows.UI.ViewManagement.UISettings().TextScaleFactor;
        var minSpreadWidth = Math.Min(920, 700 * textScale) + 360 * textScale + 16;
        var width = Math.Min(Math.Min(1600, desktopWidth - 60), minSpreadWidth + 240);
        width.Should().BeGreaterThan(minSpreadWidth, "the window must fit the spread only while the 300-DIP sidebar is closed");
        await fixture.ResizeLogicalAsync(width, 840);
        fixture.MainWindow.Patterns.Transform.Pattern.Move(20, 20);

        var paneWasOpen = Rendered(fixture.MainWindow, "FlyoutAlHaperek").Any();
        if (paneWasOpen) { await ToggleSidebarAsync(); }

        try
        {
            var chapter = (await WaitForRenderedAsync("PerekSource")).Name;
            await ClickAsync("ArticlesButton");
            var wideArticles = (await WaitForRenderedAsync("ReaderArticlesView")).BoundingRectangle;
            var wideReading = (await WaitForRenderedAsync("PerekReadingColumn")).BoundingRectangle;
            wideArticles.Right.Should().BeLessThanOrEqualTo(wideReading.Left + 4);

            await ToggleSidebarAsync();
            var sidebar = await WaitForRenderedAsync("FlyoutAlHaperek");
            var collapsed = await fixture.WaitForElementAsync(window =>
                Rendered(window, "ReaderArticlesView").FirstOrDefault(articles =>
                    articles.BoundingRectangle.Width > wideArticles.Width + 100 * scale
                    && !Rendered(window, "PerekReadingColumn").Any()));
            collapsed.Should().NotBeNull("docking navigation leaves articles in single-pane mode");
            (await WaitForRenderedAsync("PerekSource")).Name.Should().Be(chapter);

            await ClickAsync("TextButton");
            var dockedReading = await WaitForRenderedAsync("PerekReadingColumn");
            var readingBounds = dockedReading.BoundingRectangle;
            (readingBounds.Width / scale).Should().BeGreaterThanOrEqualTo(700);
            fixture.MainWindow.BoundingRectangle.Contains(readingBounds).Should().BeTrue(
                "the reading column stays inside the resized window");
            readingBounds.IntersectsWith(sidebar.BoundingRectangle).Should().BeFalse(
                "the docked sidebar must not obscure scripture");
            (await WaitForRenderedAsync("PasukText")).Should().NotBeNull();
            Rendered(fixture.MainWindow, "PerekReadingColumn").Should().ContainSingle(
                "no adjacent perek may become visible beside the docked sidebar");
            (await WaitForRenderedAsync("PerekSource")).Name.Should().Be(chapter);

            await ClickAsync("ArticlesButton");
            await WaitForRenderedAsync("ReaderArticlesView");
            await ToggleSidebarAsync();
            var restored = await fixture.WaitForElementAsync(window =>
                Rendered(window, "PerekReadingColumn").FirstOrDefault(reading =>
                    Rendered(window, "ReaderArticlesView").Any(articles =>
                        articles.BoundingRectangle.Right <= reading.BoundingRectangle.Left + 4)));
            restored.Should().NotBeNull("closing navigation restores both RTL spread lanes");
            Rendered(fixture.MainWindow, "PerekReadingColumn").Should().ContainSingle();
            (await WaitForRenderedAsync("PerekSource")).Name.Should().Be(chapter);
        }
        finally
        {
            if (Rendered(fixture.MainWindow, "FlyoutAlHaperek").Any() != paneWasOpen)
            {
                await ToggleSidebarAsync();
            }
        }
    }

    private IEnumerable<AutomationElement> Rendered(AutomationElement window, string automationId) =>
        window.FindAllDescendants(fixture.CF.ByAutomationId(automationId))
            .Where(element => fixture.HasCenterInsideWindow(element) && fixture.IsRenderedAtCenter(element));

    private async Task<AutomationElement> WaitForRenderedAsync(string automationId) =>
        await fixture.WaitForElementAsync(window => Rendered(window, automationId).FirstOrDefault())
            ?? throw new InvalidOperationException($"{automationId} must render inside the window.");

    private Task ToggleSidebarAsync() => ClickAsync("TitleBarNavigationButton");

    private async Task FocusAsync(string automationId)
    {
        fixture.ActivateWindow();
        var button = await WaitForRenderedAsync(automationId);
        button.Focus();
        button.Properties.HasKeyboardFocus.Value.Should().BeTrue();
    }

    private async Task WaitForHiddenAsync(string automationId) =>
        (await fixture.WaitForElementAsync(window =>
            !Rendered(window, automationId).Any() ? window : null))
        .Should().NotBeNull("{0} should no longer render", automationId);

    private async Task AssertVisibleFocusAsync(string hiddenAutomationId)
    {
        var focused = await fixture.WaitForElementAsync(_ =>
        {
            var element = fixture.Automation.FocusedElement();
            return element is not null && element.AutomationId != hiddenAutomationId && !element.IsOffscreen
                && element.Properties.HasKeyboardFocus.ValueOrDefault && fixture.HasCenterInsideWindow(element)
                && fixture.IsRenderedAtCenter(element) ? element : null;
        });
        focused.Should().NotBeNull("focus must move to a visible control inside the reader when {0} disappears", hiddenAutomationId);
    }

    private async Task ClickAsync(string automationId)
    {
        var button = await WaitForRenderedAsync(automationId);
        fixture.ActivateWindow();
        fixture.Click(button);
    }
}
