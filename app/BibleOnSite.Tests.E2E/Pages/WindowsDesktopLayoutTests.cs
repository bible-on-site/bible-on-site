using System.Text.Json;
using BibleOnSite.Tests.E2E.Fixtures;
using FlaUI.Core.AutomationElements;
using FlaUI.Core.Capturing;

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

    private async Task<AutomationElement> WaitForVisibleLayoutElementAsync(string automationId)
    {
        var element = await fixture.WaitForElementAsync(
            window => window.FindAllDescendants(fixture.CF.ByAutomationId(automationId))
                .FirstOrDefault(candidate => !candidate.IsOffscreen && candidate.BoundingRectangle.Width > 0
                    && fixture.HasCenterInsideWindow(candidate) && fixture.IsRenderedAtCenter(candidate)),
            TimeSpan.FromSeconds(30));
        element.Should().NotBeNull($"{automationId} must be realized on screen");
        return element!;
    }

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
