using System.Text.Json;
using BibleOnSite.Tests.E2E.Fixtures;
using FlaUI.Core.Capturing;

namespace BibleOnSite.Tests.E2E.Pages;

/// <summary>
/// #2766 Windows rendering regression coverage for the parasha catalogue:
/// a wide desktop window must keep the grouped rows in the shared readable
/// content column instead of stretching them edge-to-edge, while a narrow
/// window must still use the available width without clipping.
/// </summary>
[Collection("Offline reader")]
public sealed class ParashaListLayoutTests(OfflineReaderFixture fixture)
{
    private const double ContentColumnMaxWidth = 960;
    private const double CollectionHorizontalMargin = 8;

    [Fact]
    public async Task WideAndNarrowWindows_KeepTheParashaRowsReadableAndInsideTheWindow()
    {
        var scale = fixture.WindowScale();
        var desktopLogicalWidth = fixture.Automation.GetDesktop().BoundingRectangle.Width / scale;
        var wideTarget = Math.Min(1320, desktopLogicalWidth - 60);
        wideTarget.Should().BeGreaterThan(1100,
            "the rendering evidence must come from a desktop wide enough to exceed the 960-dip cap");
        await fixture.ResizeLogicalAsync(wideTarget, 840);
        // Park the final-sized test window in the virtual screen's quiet right
        // edge before measuring so capture does not read unrelated windows.
        fixture.MoveWindowAsideForNativeInput();
        fixture.RaiseWindowInZOrder();
        await fixture.OpenHomeTileAsync("HomeParasha");

        var wide = await WaitForVisibleParashaRowAsync();
        var wideLogicalWidth = wide.BoundingRectangle.Width / scale;
        var window = fixture.MainWindow.BoundingRectangle;
        var logicalCenterDrift = Math.Abs(CenterX(wide.BoundingRectangle) - CenterX(window)) / scale;
        CaptureScreenshot("2766-parasha-list-wide.png");
        WriteMeasurements("2766-parasha-list-wide-measurements.json", scale, window, wide, logicalCenterDrift);

        await fixture.ResizeLogicalAsync(620, 840);
        fixture.MoveWindowAsideForNativeInput();
        fixture.RaiseWindowInZOrder();
        var narrow = await WaitForVisibleParashaRowAsync();
        var narrowWindow = fixture.MainWindow.BoundingRectangle;
        CaptureScreenshot("2766-parasha-list-narrow.png");
        WriteMeasurements("2766-parasha-list-narrow-measurements.json", scale, narrowWindow, narrow, null);

        var wideExpectedRowWidth = ContentColumnMaxWidth - (2 * CollectionHorizontalMargin);
        wideLogicalWidth.Should().BeGreaterThanOrEqualTo(wideExpectedRowWidth - 4,
            "the capped rows must still use the readable width rather than collapsing to the content minimum");
        wideLogicalWidth.Should().BeLessThanOrEqualTo(wideExpectedRowWidth + 4,
            "the wide Windows parasha catalogue rows must fill the interior of the shared 960-dip content column after its 8-dip horizontal margins");
        logicalCenterDrift.Should().BeLessThanOrEqualTo(12,
            "the capped rows are centered in the desktop window rather than hugging either RTL edge");
        narrow.BoundingRectangle.Left.Should().BeGreaterThanOrEqualTo(narrowWindow.Left - 2,
            "the narrow parasha catalogue must not clip outside the window");
        narrow.BoundingRectangle.Right.Should().BeLessThanOrEqualTo(narrowWindow.Right + 2,
            "the narrow parasha catalogue must not clip outside the window");
        (narrow.BoundingRectangle.Width / scale).Should().BeLessThan(760,
            "the narrow layout continues to use the available window width rather than preserving the wide cap as fixed width");
    }

    private async Task<AutomationElement> WaitForVisibleParashaRowAsync()
    {
        var name = await fixture.WaitForElementAsync(
            window => window.FindAllDescendants(fixture.CF.ByAutomationId("ParashaName"))
                .FirstOrDefault(element => !element.IsOffscreen && element.IsEnabled && element.Name.Length > 0),
            TimeSpan.FromSeconds(30));
        name.Should().NotBeNull("the row content must be visible inside the measured row");
        for (var node = name!.Parent; node is not null; node = node.Parent)
        {
            if (node.Patterns.Invoke.TryGetPattern(out _))
            {
                return node;
            }
        }

        throw new InvalidOperationException($"No invocable parasha row contains {name.Name}.");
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
        AutomationElement row, double? centerDrift)
    {
        var payload = new
        {
            scale,
            window = LogicalBounds(window, scale),
            row = LogicalBounds(row.BoundingRectangle, scale),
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
