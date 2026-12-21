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
        fixture.MainWindow.Patterns.Transform.Pattern.Move(0, 0);
        await fixture.ResizeLogicalAsync(wideTarget, 840);
        await fixture.OpenHomeTileAsync("HomeCalendar");

        var wide = await WaitForCalendarContentAsync();
        var wideLogicalWidth = wide.BoundingRectangle.Width / scale;
        wideLogicalWidth.Should().BeGreaterThanOrEqualTo(ContentColumnMaxWidth - 4,
            "the capped column must still use the readable width rather than collapsing to the content minimum");
        wideLogicalWidth.Should().BeLessThanOrEqualTo(ContentColumnMaxWidth + 4,
            "the wide Windows calendar must use the shared 960-dip content column");

        var window = fixture.MainWindow.BoundingRectangle;
        var logicalCenterDrift = Math.Abs(CenterX(wide.BoundingRectangle) - CenterX(window)) / scale;
        logicalCenterDrift.Should().BeLessThanOrEqualTo(12,
            "the capped column is centered in the desktop window rather than hugging either RTL edge");
        CaptureScreenshot("2766-learning-calendar-wide.png");

        await fixture.ResizeLogicalAsync(620, 840);
        var narrow = await WaitForCalendarContentAsync();
        var narrowWindow = fixture.MainWindow.BoundingRectangle;
        narrow.BoundingRectangle.Left.Should().BeGreaterThanOrEqualTo(narrowWindow.Left - 2,
            "the narrow calendar must not clip outside the window");
        narrow.BoundingRectangle.Right.Should().BeLessThanOrEqualTo(narrowWindow.Right + 2,
            "the narrow calendar must not clip outside the window");
        (narrow.BoundingRectangle.Width / scale).Should().BeLessThan(760,
            "the narrow layout continues to use the available window width rather than preserving the wide cap as fixed width");
        CaptureScreenshot("2766-learning-calendar-narrow.png");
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
        var artifacts = Path.GetFullPath(Path.Join(AppContext.BaseDirectory, "..", "..", "..", "..", "..", ".artifacts"));
        Directory.CreateDirectory(artifacts);
        using var capture = Capture.Element(fixture.MainWindow);
        capture.ToFile(Path.Join(artifacts, name));
    }
}
