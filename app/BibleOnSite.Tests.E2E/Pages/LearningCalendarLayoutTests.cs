using System.Text.Json;
using BibleOnSite.Tests.E2E.Fixtures;
using FlaUI.Core.Capturing;

namespace BibleOnSite.Tests.E2E.Pages;

/// <summary>
/// #2766 Windows rendering regression coverage for the learning calendar:
/// a wide desktop window must keep the month grid in the shared readable
/// content column instead of stretching it edge-to-edge, while a narrow
/// window must still use the available width without clipping.
/// </summary>
[Collection("Offline reader")]
public sealed class LearningCalendarLayoutTests(OfflineReaderFixture fixture)
{
    private const double ContentColumnMaxWidth = 960;

    [Fact]
    public async Task WideAndNarrowWindows_KeepTheCalendarColumnReadableAndInsideTheWindow()
    {
        await fixture.OpenHomeAsync();
        var scale = fixture.WindowScale();
        var desktopLogicalWidth = fixture.Automation.GetDesktop().BoundingRectangle.Width / scale;
        var wideTarget = Math.Min(1320, desktopLogicalWidth - 60);
        wideTarget.Should().BeGreaterThan(1100,
            "the rendering evidence must come from a desktop wide enough to exceed the 960-dip cap");
        await fixture.ResizeLogicalAsync(wideTarget, 840);
        // Park the final-sized test window in the virtual screen's quiet right
        // edge before measuring so capture does not read unrelated windows.
        fixture.MoveWindowAsideForNativeInput();
        await fixture.OpenHomeTileAsync("HomeCalendar");

        var wide = await WaitForCalendarContentAsync();
        var wideLogicalWidth = wide.BoundingRectangle.Width / scale;
        var window = fixture.MainWindow.BoundingRectangle;
        var logicalCenterDrift = Math.Abs(CenterX(wide.BoundingRectangle) - CenterX(window)) / scale;
        CaptureScreenshot("2766-learning-calendar-wide.png");
        WriteMeasurements("2766-learning-calendar-wide-measurements.json", scale, window, wide, logicalCenterDrift);
        wideLogicalWidth.Should().BeGreaterThanOrEqualTo(ContentColumnMaxWidth - 4,
            "the capped column must still use the readable width rather than collapsing to the content minimum");
        wideLogicalWidth.Should().BeLessThanOrEqualTo(ContentColumnMaxWidth + 4,
            "the wide Windows calendar must use the shared 960-dip content column");
        logicalCenterDrift.Should().BeLessThanOrEqualTo(12,
            "the capped column is centered in the desktop window rather than hugging either RTL edge");

        await fixture.ResizeLogicalAsync(620, 840);
        fixture.MoveWindowAsideForNativeInput();
        var narrow = await WaitForCalendarContentAsync();
        var narrowWindow = fixture.MainWindow.BoundingRectangle;
        CaptureScreenshot("2766-learning-calendar-narrow.png");
        WriteMeasurements("2766-learning-calendar-narrow-measurements.json", scale, narrowWindow, narrow, null);
        narrow.BoundingRectangle.Left.Should().BeGreaterThanOrEqualTo(narrowWindow.Left - 2,
            "the narrow calendar must not clip outside the window");
        narrow.BoundingRectangle.Right.Should().BeLessThanOrEqualTo(narrowWindow.Right + 2,
            "the narrow calendar must not clip outside the window");
        (narrow.BoundingRectangle.Width / scale).Should().BeLessThan(760,
            "the narrow layout continues to use the available window width rather than preserving the wide cap as fixed width");
    }

    private async Task<AutomationElement> WaitForCalendarContentAsync()
    {
        var content = await fixture.WaitForVisibleAsync("CalendarContentColumn", TimeSpan.FromSeconds(30));
        content.Should().NotBeNull("the learning calendar content column must be realized");
        (await fixture.WaitForVisibleAsync("CalendarGrid", TimeSpan.FromSeconds(30)))
            .Should().NotBeNull("the month grid must be visible inside the measured column");
        return content!;
    }

    private static double CenterX(System.Drawing.Rectangle rectangle) => rectangle.Left + (rectangle.Width / 2.0);

    private void CaptureScreenshot(string name)
    {
        // Raise without stealing foreground activation; the window was parked
        // in a quiet screen region before measurement.
        fixture.RaiseWindowInZOrder();
        using var capture = Capture.Element(fixture.MainWindow);
        capture.ToFile(Path.Join(ArtifactsDirectory(), name));
    }

    private static void WriteMeasurements(string name, double scale, System.Drawing.Rectangle window,
        AutomationElement content, double? centerDrift)
    {
        var payload = new
        {
            scale,
            window = LogicalBounds(window, scale),
            content = LogicalBounds(content.BoundingRectangle, scale),
            centerDrift,
        };
        File.WriteAllText(Path.Join(ArtifactsDirectory(), name),
            JsonSerializer.Serialize(payload, new JsonSerializerOptions { WriteIndented = true }));
    }

    private static Dictionary<string, double> LogicalBounds(System.Drawing.Rectangle rectangle, double scale) => new()
    {
        ["left"] = rectangle.Left / scale,
        ["top"] = rectangle.Top / scale,
        ["right"] = rectangle.Right / scale,
        ["bottom"] = rectangle.Bottom / scale,
        ["width"] = rectangle.Width / scale,
        ["height"] = rectangle.Height / scale,
    };

    private static string ArtifactsDirectory()
    {
        var artifacts = Path.GetFullPath(Path.Join(AppContext.BaseDirectory, "..", "..", "..", "..", "..", ".artifacts"));
        Directory.CreateDirectory(artifacts);
        return artifacts;
    }
}
