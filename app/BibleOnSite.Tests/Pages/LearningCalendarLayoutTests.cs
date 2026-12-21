using System.Xml.Linq;

namespace BibleOnSite.Tests.Pages;

/// <summary>
/// Windows desktop layout contract for the learning calendar (#2766): a
/// maximized desktop window must not stretch the seven-column month grid
/// across the monitor, while non-Windows platforms keep their fill layout.
/// </summary>
public class LearningCalendarLayoutTests
{
    private static readonly string AppRoot = FindAppRoot();
    private static readonly XNamespace Maui = "http://schemas.microsoft.com/dotnet/2021/maui";
    private static readonly XNamespace Xaml = "http://schemas.microsoft.com/winfx/2009/xaml";

    private static XElement ContentColumn => XDocument.Load(Path.Join(AppRoot, "Pages", "LearningCalendarPage.xaml"))
        .Descendants(Maui + "Grid")
        .Single(grid => (string?)grid.Attribute("Grid.Row") == "1" &&
            ((string?)grid.Attribute("AutomationId")) == "CalendarContentColumn");

    [Fact]
    public void Windows_wide_layout_caps_the_calendar_column_at_the_shared_content_width()
    {
        var onPlatform = ContentColumn.Element(Maui + "Grid.MaximumWidthRequest")?.Element(Maui + "OnPlatform");
        onPlatform.Should().NotBeNull("the calendar needs the Windows desktop width cap");
        var requiredOnPlatform = onPlatform!;
        ((string?)requiredOnPlatform.Attribute("Default")).Should().Be("{x:Static x:Double.PositiveInfinity}",
            "mobile platforms keep the existing fill layout");
        ((string?)requiredOnPlatform.Attribute(Xaml + "TypeArguments")).Should().Be("x:Double");

        var windows = requiredOnPlatform.Elements(Maui + "On")
            .SingleOrDefault(on => ((string?)on.Attribute("Platform")) == "Windows");
        windows.Should().NotBeNull("Windows needs the adaptive desktop exception");
        ((string?)windows!.Attribute("Value")).Should().Be("{x:Static helpers:DesktopLayout.ContentColumnMaxWidth}");
    }

    [Fact]
    public void Windows_wide_layout_centers_the_capped_column_without_changing_mobile_fill()
    {
        var onPlatform = ContentColumn.Element(Maui + "Grid.HorizontalOptions")?.Element(Maui + "OnPlatform");
        onPlatform.Should().NotBeNull("the capped calendar must center instead of hugging one side");
        var requiredOnPlatform = onPlatform!;
        ((string?)requiredOnPlatform.Attribute("Default")).Should().Be("Fill");
        ((string?)requiredOnPlatform.Attribute(Xaml + "TypeArguments")).Should().Be("LayoutOptions");

        var windows = requiredOnPlatform.Elements(Maui + "On")
            .SingleOrDefault(on => ((string?)on.Attribute("Platform")) == "Windows");
        windows.Should().NotBeNull("Windows needs the centered desktop presentation");
        ((string?)windows!.Attribute("Value")).Should().Be("Center");
    }

    private static string FindAppRoot()
    {
        var dir = AppContext.BaseDirectory;
        while (dir != null)
        {
            var candidate = Path.Join(dir, "BibleOnSite");
            if (Directory.Exists(candidate) && File.Exists(Path.Join(candidate, "BibleOnSite.csproj")))
            {
                return candidate;
            }

            var siblingCandidate = Path.Join(Path.GetDirectoryName(dir)!, "BibleOnSite");
            if (Directory.Exists(siblingCandidate) && File.Exists(Path.Join(siblingCandidate, "BibleOnSite.csproj")))
            {
                return siblingCandidate;
            }

            dir = Path.GetDirectoryName(dir);
        }

        throw new InvalidOperationException(
            "Could not locate BibleOnSite project root from " + AppContext.BaseDirectory);
    }
}
