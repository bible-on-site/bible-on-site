using System.Drawing;
using System.Text.Json;
using BibleOnSite.Tests.E2E.Fixtures;
using BibleOnSite.Tests.E2E.Navigation;
using FlaUI.Core.AutomationElements;
using FlaUI.Core.Capturing;
using FlaUI.Core.Definitions;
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
    public async Task NarrowTabletAndSnappedWindows_KeepReaderChromeInsideTheViewport()
    {
        await fixture.OpenHomeAsync();
        await fixture.OpenDailyPerekAsync();
        await WaitForVisibleLayoutElementAsync("PerekReadingColumn");

        foreach (var (logicalWidth, logicalHeight, artifact) in new[]
        {
            (820d, 1080d, "4328-reader-tablet-820.png"),
            (680d, 900d, "4328-reader-snapped-680.png"),
            (460d, 700d, "4328-reader-narrow-460.png"),
        })
        {
            await fixture.ResizeLogicalAsync(logicalWidth, logicalHeight);
            fixture.MoveWindowAsideForNativeInput();
            var source = await WaitForVisibleLayoutElementAsync("PerekSource");
            var dockButtons = await WaitForDockButtonsAsync();
            var toolbarButtons = new[]
            {
                await WaitForVisibleLayoutElementAsync("ReaderMenuButton"),
                await WaitForVisibleLayoutElementAsync("PreviousUnitToolbarButton"),
                await WaitForVisibleLayoutElementAsync("NextUnitToolbarButton"),
            };
            CaptureScreenshot(artifact);
            var window = fixture.MainWindow.BoundingRectangle;

            source.BoundingRectangle.Left.Should().BeGreaterThanOrEqualTo(window.Left - 2,
                $"the source pill stays inside a {logicalWidth}-dip window");
            source.BoundingRectangle.Right.Should().BeLessThanOrEqualTo(window.Right + 2);
            foreach (var button in dockButtons)
            {
                button.BoundingRectangle.Left.Should().BeGreaterThanOrEqualTo(window.Left - 2,
                    $"{button.Properties.AutomationId.ValueOrDefault} must not clip at {logicalWidth} dips");
                button.BoundingRectangle.Right.Should().BeLessThanOrEqualTo(window.Right + 2,
                    $"{button.Properties.AutomationId.ValueOrDefault} must not clip at {logicalWidth} dips");
                button.BoundingRectangle.Bottom.Should().BeLessThanOrEqualTo(window.Bottom + 2,
                    $"{button.Properties.AutomationId.ValueOrDefault} must remain vertically visible at {logicalWidth} dips");
            }
            foreach (var button in toolbarButtons)
            {
                button.BoundingRectangle.Left.Should().BeGreaterThanOrEqualTo(window.Left - 2,
                    $"{button.Properties.AutomationId.ValueOrDefault} must not clip at {logicalWidth} dips");
                button.BoundingRectangle.Right.Should().BeLessThanOrEqualTo(window.Right + 2,
                    $"{button.Properties.AutomationId.ValueOrDefault} must not clip at {logicalWidth} dips");
            }
        }
    }

    [Fact]
    public async Task MaximizedWindows_PerushimDockKeepsTheCompanionLaneAndReadableActions()
    {
        await fixture.OpenHomeAsync();
        var scale = fixture.WindowScale();
        var desktopLogicalWidth = fixture.Automation.GetDesktop().BoundingRectangle.Width / scale;
        desktopLogicalWidth.Should().BeGreaterThan(1100,
            "the maximize evidence must exceed the adaptive breakpoint");
        await fixture.OpenDailyPerekAsync();
        await WaitForVisibleLayoutElementAsync("PerekReadingColumn");
        await InvokeButtonAsync("PerushimChevronButton");

        var windowPattern = fixture.MainWindow.Patterns.Window.Pattern;
        if (windowPattern.WindowVisualState.Value != WindowVisualState.Normal)
        {
            windowPattern.SetWindowVisualState(WindowVisualState.Normal);
        }
        windowPattern.SetWindowVisualState(WindowVisualState.Maximized);
        try
        {
            (await fixture.WaitForElementAsync(window =>
                    window.BoundingRectangle.Width / scale >= desktopLogicalWidth - 20 ? window : null,
                    TimeSpan.FromSeconds(10))).Should().NotBeNull("the window reaches the maximized desktop frame");

            var sheet = await WaitForVisibleLayoutElementAsync("PerushimContentViewport");
            var reading = await WaitForVisibleLayoutElementAsync("PerekReadingColumn");
            var dockButtons = await WaitForDockButtonsAsync();
            CaptureScreenshot("4328-perushim-dock-maximized.png");
            var sheetMeasurement = Measure(sheet, scale);
            var readingMeasurement = Measure(reading, scale);
            var dockMeasurement = MeasureUnion(dockButtons, scale);
            WriteMeasurements("4328-perushim-dock-maximized-measurements.json", scale,
                fixture.MainWindow.BoundingRectangle, new Dictionary<string, MeasuredElement>
                {
                    ["perushim"] = sheetMeasurement,
                    ["reading"] = readingMeasurement,
                    ["dock"] = dockMeasurement,
                });

            sheetMeasurement.Right.Should().BeLessThanOrEqualTo(readingMeasurement.Left + 4,
                "maximizing keeps the selector in the physical left companion lane");
            sheetMeasurement.Width.Should().BeInRange(356, 564);
            dockMeasurement.Left.Should().BeGreaterThanOrEqualTo(readingMeasurement.Left - 4);
            dockMeasurement.Right.Should().BeLessThanOrEqualTo(readingMeasurement.Right + 4);
            Math.Abs(Center(dockMeasurement) - Center(readingMeasurement)).Should().BeLessThanOrEqualTo(12,
                "maximizing does not scatter the compact reader dock across the desktop");
        }
        finally
        {
            windowPattern.SetWindowVisualState(WindowVisualState.Normal);
        }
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
        var readerSource = (await WaitForVisibleLayoutElementAsync("PerekSource")).Name;
        await InvokeButtonAsync("PerushimChevronButton");
        var sheet = await WaitForVisibleLayoutElementAsync("PerushimContentViewport");
        await WaitForVisibleLayoutElementAsync("PerushimCloseButton");
        foreach (var automationId in new[] { "PreviousUnitToolbarButton", "NextUnitToolbarButton" })
        {
            var button = await FindOnscreenElementAsync(automationId, TimeSpan.FromSeconds(5));
            button.Should().NotBeNull("the chevrons stay visible behind the docked pane");
            button!.IsEnabled.Should().BeFalse("the docked perushim pane owns unit navigation");
        }
        IsVisible(fixture.MainWindow, "PerushimDragGrip").Should().BeFalse("the docked pane has no drag grip");
        var reading = await WaitForVisibleLayoutElementAsync("PerekReadingColumn");
        var bottomBar = await WaitForVisibleLayoutElementAsync("ReaderBottomBarSurface");
        // The code-built Border is not a reliable WinUI accessibility node,
        // so the union of its realized action buttons is the visible dock geometry.
        var dockButtons = await WaitForDockButtonsAsync();
        var wideWindow = fixture.MainWindow.BoundingRectangle;
        CaptureScreenshot("4266-perushim-dock-wide.png");
        var wideMeasurements = new Dictionary<string, MeasuredElement>
        {
            ["perushim"] = Measure(sheet, scale),
            ["reading"] = Measure(reading, scale),
            ["bottomBar"] = Measure(bottomBar, scale),
            ["dock"] = MeasureUnion(dockButtons, scale),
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
        var wideDock = wideMeasurements["dock"];
        wideDock.Left.Should().BeGreaterThanOrEqualTo(wideReading.Left - 4,
            "the visible dock must not cover the docked selector even when accessibility text scaling widens its captions");
        wideDock.Right.Should().BeLessThanOrEqualTo(wideReading.Right + 4,
            "the visible dock stays inside the scripture lane");
        Math.Abs(Center(wideDock) - Center(wideReading)).Should().BeLessThanOrEqualTo(12,
            "the floating reader actions stay centered under scripture while perushim are docked");

        var closeButton = await WaitForVisibleLayoutElementAsync("PerushimCloseButton");

        var selectionStatus = await WaitForVisibleLayoutElementAsync("PerushimSelectionStatus");
        var initialStatus = selectionStatus.Name;
        var rowTargets = PerushRowTargets();
        rowTargets.Should().NotBeEmpty("the offline perushim cache exposes real selector rows");

        Point? activeRowTarget = null;
        var activeRowIndex = -1;
        string? touchedStatus = null;
        for (var rowIndex = 0; rowIndex < rowTargets.Length; rowIndex++)
        {
            var target = rowTargets[rowIndex];
            fixture.IsRenderedAtPoint(sheet, target).Should().BeTrue(
                "the injected perushim contact must land inside the docked pane rather than covered chrome");
            touchedStatus = await TapPerushRowAndWaitForStatusChangeAsync(target, usePen: false, initialStatus);
            if (touchedStatus is not null)
            {
                activeRowTarget = target;
                activeRowIndex = rowIndex;
                break;
            }
        }
        activeRowTarget.Should().NotBeNull(
            "touch must toggle at least one enabled perush row in the docked companion");
        var penStatus = await TapPerushRowAndWaitForStatusChangeAsync(
            activeRowTarget!.Value, usePen: true, touchedStatus!);
        penStatus.Should().Be(initialStatus,
            "a pen tap on the same row toggles the touch selection back off");
        var selectedStatus = await TapPerushRowAndWaitForStatusChangeAsync(
            activeRowTarget!.Value, usePen: false, penStatus!);
        selectedStatus.Should().Be(touchedStatus,
            "the row is left selected so narrow/wide recreation proves the selector state survives");

        var closeTarget = Center(closeButton.BoundingRectangle);
        fixture.IsRenderedAtPoint(closeButton, closeTarget).Should().BeTrue(
            "the docked close glyph is the live hit target");
        fixture.ActivateWindow();
        await WindowsInputInjection.TapTouchAsync(closeTarget);
        var closedProof = await fixture.WaitForElementAsync(
            window =>
            {
                var sheetCandidate = window.FindAllDescendants(fixture.CF.ByAutomationId("PerushimContentViewport"))
                    .FirstOrDefault();
                return sheetCandidate is null || sheetCandidate.IsOffscreen ? window : null;
            },
            TimeSpan.FromSeconds(5));
        closedProof.Should().NotBeNull("touching the docked close action closes the companion");
        (await fixture.WaitForVisibleAsync("NextUnitToolbarButton")).Should().NotBeNull(
            "dismissing the docked pane restores navigation to the next perek");

        await InvokeButtonAsync("PerushimChevronButton");
        await WaitForVisibleLayoutElementAsync("PerushimContentViewport");
        (await WaitForVisibleLayoutElementAsync("PerushimSelectionStatus")).Name.Should().Be(selectedStatus,
            "closing and reopening the docked selector preserves the checked perush");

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
        (await WaitForVisibleLayoutElementAsync("PerushimSelectionStatus")).Name.Should().Be(selectedStatus,
            "collapsing the dock into a bottom sheet preserves the checked perush");
        (await FindOnscreenElementAsync("PerushimCloseButton", TimeSpan.FromSeconds(1))).Should().BeNull(
            "the narrow bottom sheet does not show the docked pane's close action");

        await fixture.ResizeLogicalAsync(wideTarget, 840);
        var restoredSheet = await WaitForVisibleLayoutElementAsync("PerushimContentViewport");
        var restoredReading = await WaitForVisibleLayoutElementAsync("PerekReadingColumn");
        var restoredSheetMeasurement = Measure(restoredSheet, scale);
        var restoredReadingMeasurement = Measure(restoredReading, scale);
        restoredSheetMeasurement.Right.Should().BeLessThanOrEqualTo(restoredReadingMeasurement.Left + 4,
            "widening redocks the selector without closing it");
        restoredSheetMeasurement.Width.Should().BeInRange(356, 564);
        (await WaitForVisibleLayoutElementAsync("PerushimSelectionStatus")).Name.Should().Be(selectedStatus,
            "redocking the selector preserves the checked perush without reloading reader state");
        (await WaitForVisibleLayoutElementAsync("PerekSource")).Name.Should().Be(readerSource,
            "the narrow/wide layout recreation keeps the same reader unit");
        (await FindOnscreenElementAsync("PerushimCloseButton", TimeSpan.FromSeconds(3))).Should().NotBeNull(
            "redocking restores the pane close action");

        var restoreTargets = PerushRowTargets();
        restoreTargets.Length.Should().BeGreaterThan(activeRowIndex,
            "the redocked selector still realizes the row used by the input test");
        var restoredStatus = await TapPerushRowAndWaitForStatusChangeAsync(
            restoreTargets[activeRowIndex], usePen: false, selectedStatus!);
        restoredStatus.Should().Be(initialStatus,
            "the interaction test restores the perush selection it borrowed from the shared reader fixture");

        await InvokeButtonAsync("PerushimCloseButton");
        var closed = await fixture.WaitForElementAsync(
            window => !IsVisible(window, "PerushimContentViewport") ? window : null,
            TimeSpan.FromSeconds(5));
        closed.Should().NotBeNull("invoking the close button dismisses the docked selector");
    }

    private bool IsVisible(AutomationElement window, string automationId) =>
        window.FindAllDescendants(fixture.CF.ByAutomationId(automationId)).Any(element => !element.IsOffscreen);

    [Theory]
    [InlineData("SettingsDisplayRow", "DisplayPreferencesContentColumn")]
    [InlineData("SettingsPerekRow", "PerekPreferencesContentColumn")]
    [InlineData("RecitationSettingsRow", "RecitationPreferencesContentColumn")]
    [InlineData("SettingsSoundRow", "SoundPreferencesContentColumn")]
    [InlineData("SettingsSupportRow", "SupportPreferencesContentColumn")]
    [InlineData("SettingsPacksRow", "ExtensionPacksContentColumn")]
    public async Task WideWindows_CenterEachSettingsSubpage(string rowId, string columnId)
    {
        await fixture.OpenHomeAsync();
        var scale = fixture.WindowScale();
        var desktopLogicalWidth = fixture.Automation.GetDesktop().BoundingRectangle.Width / scale;
        var wideTarget = Math.Min(1320, desktopLogicalWidth - 60);
        wideTarget.Should().BeGreaterThan(1100);
        await fixture.ResizeLogicalAsync(wideTarget, 840);
        fixture.MoveWindowAsideForNativeInput();

        await OpenSettingsSubpageAsync(rowId);
        var column = await WaitForVisibleLayoutElementAsync(columnId);

        AssertCappedAndCentered(Measure(column, scale), fixture.MainWindow.BoundingRectangle, scale, ContentColumnMaxWidth, columnId);
    }

    [Fact]
    public async Task DisplaySettings_FontSliderExposesItsHebrewName()
    {
        await OpenSettingsSubpageAsync("SettingsDisplayRow");

        var slider = await WaitForVisibleLayoutElementAsync("FontFactorSlider");

        slider.Name.Should().Be("גודל גופן");
        slider.Properties.IsKeyboardFocusable.Value.Should().BeTrue();
    }

    [Fact]
    public async Task PerekSettings_InvokingStartupOptionsMovesTheUiaSelectedState()
    {
        await OpenSettingsSubpageAsync("SettingsPerekRow");
        var today = await WaitForVisibleLayoutElementAsync("PerekTodaysOption");
        var last = await WaitForVisibleLayoutElementAsync("PerekLastLearntOption");
        today.Name.Should().Be("הפרק של היום");
        last.Name.Should().Be("האחרון שלמדתי");
        today.Properties.IsKeyboardFocusable.Value.Should().BeTrue();
        last.Properties.IsKeyboardFocusable.Value.Should().BeTrue();

        var original = ItemStatus(today) == "נבחר" ? today : last;
        var other = ReferenceEquals(original, today) ? last : today;
        ItemStatus(original).Should().Be("נבחר");
        ItemStatus(other).Should().BeEmpty();

        try
        {
            other.AsButton().Invoke();
            await WaitForSelectionAsync(other, original);
        }
        finally
        {
            original.AsButton().Invoke();
        }
        await WaitForSelectionAsync(original, other);
    }

    private async Task OpenSettingsSubpageAsync(string rowId)
    {
        await fixture.OpenHomeTileAsync("HomePreferences");
        var row = await WaitForVisibleLayoutElementAsync(rowId);
        row.AsButton().Invoke();
    }

    private async Task WaitForSelectionAsync(AutomationElement selected, AutomationElement unselected)
    {
        var result = await fixture.WaitForElementAsync(_ =>
            ItemStatus(selected) == "נבחר" && ItemStatus(unselected).Length == 0 ? selected : null);
        result.Should().NotBeNull("UIA must announce only {0} as selected", selected.Name);
    }

    private static string ItemStatus(AutomationElement element) =>
        element.Properties.ItemStatus.ValueOrDefault ?? string.Empty;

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

    private Point[] PerushRowTargets() => fixture.MainWindow.FindAllDescendants(fixture.CF.ByAutomationId("PerushCheckBox"))
        .Where(candidate => !candidate.IsOffscreen && candidate.BoundingRectangle.Width > 0
            && fixture.HasCenterInsideWindow(candidate))
        .OrderBy(candidate => candidate.BoundingRectangle.Top)
        .Take(4)
        .Select(candidate => Center(candidate.BoundingRectangle))
        .ToArray();

    private async Task<string?> TapPerushRowAndWaitForStatusChangeAsync(
        Point target,
        bool usePen,
        string previousStatus)
    {
        fixture.ActivateWindow();
        if (usePen)
        {
            await WindowsInputInjection.TapPenAsync(target);
        }
        else
        {
            await WindowsInputInjection.TapTouchAsync(target);
        }

        var changed = await fixture.WaitForElementAsync(
            window => window.FindAllDescendants(fixture.CF.ByAutomationId("PerushimSelectionStatus"))
                .FirstOrDefault(candidate => !candidate.IsOffscreen && candidate.Name != previousStatus),
            TimeSpan.FromSeconds(2));
        return changed?.Name;
    }

    private async Task<AutomationElement[]> WaitForDockButtonsAsync() =>
    [
        await WaitForVisibleLayoutElementAsync("TextButton"),
        await WaitForVisibleLayoutElementAsync("ReadingTabButton"),
        await WaitForVisibleLayoutElementAsync("ArticlesButton"),
        await WaitForVisibleLayoutElementAsync("PerushimChevronButton"),
        await WaitForVisibleLayoutElementAsync("FullScreenButton"),
    ];

    private async Task<AutomationElement?> FindOnscreenElementAsync(string automationId, TimeSpan timeout) =>
        await fixture.WaitForElementAsync(
            window => window.FindAllDescendants(fixture.CF.ByAutomationId(automationId))
                .FirstOrDefault(candidate => !candidate.IsOffscreen && candidate.BoundingRectangle.Width > 0
                    && fixture.HasCenterInsideWindow(candidate)),
            timeout);

    private static Point Center(Rectangle bounds) =>
        new(bounds.Left + bounds.Width / 2, bounds.Top + bounds.Height / 2);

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

    private static MeasuredElement MeasureUnion(IReadOnlyCollection<AutomationElement> elements, double scale)
    {
        elements.Should().NotBeEmpty();
        var bounds = elements.Select(element => element.BoundingRectangle).ToArray();
        var left = bounds.Min(rectangle => rectangle.Left);
        var top = bounds.Min(rectangle => rectangle.Top);
        var right = bounds.Max(rectangle => rectangle.Right);
        var bottom = bounds.Max(rectangle => rectangle.Bottom);
        return new MeasuredElement(left / scale, top / scale, right / scale, bottom / scale,
            (right - left) / scale, (bottom - top) / scale);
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
        var textScale = new global::Windows.UI.ViewManagement.UISettings().TextScaleFactor;
        var minSpreadWidth = MinimumSpreadWidth(textScale);
        var width = Math.Min(desktopWidth - 60, minSpreadWidth + 240);
        await fixture.ResizeLogicalAsync(width, 840);
        fixture.MoveWindowAsideForNativeInput();
        if (Rendered(fixture.MainWindow, "FlyoutAlHaperek").FirstOrDefault() is { } initialNavRow &&
            IsNavPaneExpanded(initialNavRow))
        {
            await ToggleSidebarAsync();
            await WaitForNavPaneCollapsedAsync();
        }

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
        var minSpreadWidth = MinimumSpreadWidth(textScale);
        var width = Math.Min(desktopWidth - 60, minSpreadWidth + 240);
        width.Should().BeGreaterThan(minSpreadWidth, "the window must fit the spread beside the collapsed sidebar rail");
        await fixture.ResizeLogicalAsync(width, 840);
        fixture.MoveWindowAsideForNativeInput();

        var paneWasOpen = Rendered(fixture.MainWindow, "FlyoutAlHaperek").FirstOrDefault() is { } initialNavRow &&
            IsNavPaneExpanded(initialNavRow);
        if (paneWasOpen)
        {
            await ToggleSidebarAsync();
            await WaitForNavPaneCollapsedAsync();
        }

        try
        {
            var chapter = (await WaitForRenderedAsync("PerekSource")).Name;
            await ClickAsync("ArticlesButton");
            var wideArticles = (await WaitForRenderedAsync("ReaderArticlesView")).BoundingRectangle;
            var wideReading = (await WaitForRenderedAsync("PerekReadingColumn")).BoundingRectangle;
            wideArticles.Right.Should().BeLessThanOrEqualTo(wideReading.Left + 4);

            await ToggleSidebarAsync();
            var sidebar = await WaitForNavPaneExpandedAsync();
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
            var navIsOpen = Rendered(fixture.MainWindow, "FlyoutAlHaperek").FirstOrDefault() is { } navRow &&
                IsNavPaneExpanded(navRow);
            if (navIsOpen != paneWasOpen)
            {
                await ToggleSidebarAsync();
            }
        }
    }

    private static double MinimumSpreadWidth(double textScale) =>
        Math.Min(920, 700 * textScale) + 360 * textScale + 16;

    // WinUI keeps a 48-DIP collapsed rail, so row presence alone is not pane openness.
    private bool IsNavPaneExpanded(AutomationElement row) =>
        row.BoundingRectangle.Width / fixture.WindowScale() > 150;

    private async Task<AutomationElement> WaitForNavPaneExpandedAsync()
    {
        var expanded = await fixture.WaitForElementAsync(window =>
            Rendered(window, "FlyoutAlHaperek").FirstOrDefault(IsNavPaneExpanded));
        if (expanded is null)
        {
            throw new InvalidOperationException(
                $"the navigation pane should expand. Candidates: {DescribeCandidates("FlyoutAlHaperek")}");
        }
        return expanded;
    }

    private async Task WaitForNavPaneCollapsedAsync()
    {
        var collapsed = await fixture.WaitForElementAsync(window =>
        {
            var rows = Rendered(window, "FlyoutAlHaperek").ToArray();
            return rows.Length > 0 && rows.All(row => !IsNavPaneExpanded(row)) ? window : null;
        });
        if (collapsed is null)
        {
            throw new InvalidOperationException(
                $"the navigation pane should collapse. Candidates: {DescribeCandidates("FlyoutAlHaperek")}");
        }
    }

    private IEnumerable<AutomationElement> Rendered(AutomationElement window, string automationId) =>
        window.FindAllDescendants(fixture.CF.ByAutomationId(automationId))
            .Where(element => fixture.HasCenterInsideWindow(element) && fixture.IsRenderedAtCenter(element));

    private async Task<AutomationElement> WaitForRenderedAsync(string automationId)
    {
        var rendered = await fixture.WaitForElementAsync(window => Rendered(window, automationId).FirstOrDefault());
        if (rendered is not null)
        {
            return rendered;
        }

        throw new InvalidOperationException(
            $"{automationId} must render inside the window. Candidates: {DescribeCandidates(automationId)}");
    }

    private string DescribeCandidates(string automationId)
    {
        var candidates = fixture.MainWindow.FindAllDescendants(fixture.CF.ByAutomationId(automationId)).ToArray();
        if (candidates.Length == 0)
        {
            return "none";
        }

        return string.Join("; ", candidates.Select(candidate =>
        {
            var bounds = candidate.BoundingRectangle;
            var centerInside = fixture.HasCenterInsideWindow(candidate);
            var rendered = centerInside && fixture.IsRenderedAtCenter(candidate);
            return $"offscreen={candidate.IsOffscreen} rect={bounds.Left},{bounds.Top},{bounds.Right},{bounds.Bottom} " +
                $"logicalWidth={bounds.Width / fixture.WindowScale():0.#} centerInside={centerInside} rendered={rendered}";
        }));
    }

    private Task ToggleSidebarAsync() => ClickAsync("TitleBarNavigationButton");

    private async Task FocusAsync(string automationId)
    {
        fixture.ActivateWindow();
        var button = await WaitForRenderedAsync(automationId);
        button.Focus();
        button.Properties.HasKeyboardFocus.Value.Should().BeTrue();
    }

    private async Task WaitForHiddenAsync(string automationId)
    {
        var hidden = await fixture.WaitForElementAsync(window =>
            !Rendered(window, automationId).Any() ? window : null);
        if (hidden is null)
        {
            throw new InvalidOperationException(
                $"{automationId} should no longer render. Candidates: {DescribeCandidates(automationId)}");
        }
    }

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
