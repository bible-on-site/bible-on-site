using System.Xml.Linq;

namespace BibleOnSite.Tests.Pages;

/// <summary>
/// Windows desktop layout contract for the parasha catalogue (#2766): a
/// maximized desktop window must not stretch the grouped list across the
/// monitor, while non-Windows platforms keep their fill layout.
/// </summary>
public class ParashaListLayoutTests
{
    private static readonly string AppRoot = FindAppRoot();
    private static readonly XNamespace Maui = "http://schemas.microsoft.com/dotnet/2021/maui";
    private static readonly XNamespace Xaml = "http://schemas.microsoft.com/winfx/2009/xaml";

    private static XElement ContentColumn => XDocument.Load(Path.Join(AppRoot, "Pages", "ParashaListPage.xaml"))
        .Descendants(Maui + "CollectionView")
        .Single(list => ((string?)list.Attribute("ItemsSource")) == "{Binding Groups}");

    [Fact]
    public void Windows_wide_layout_caps_the_parasha_list_at_the_shared_content_width()
    {
        ((string?)ContentColumn.Attribute("Margin")).Should().Be("8",
            "the Windows regression measures the row interior after the collection's horizontal margin");

        var onPlatform = ContentColumn.Element(Maui + "CollectionView.MaximumWidthRequest")?.Element(Maui + "OnPlatform");
        Assert.NotNull(onPlatform);
        var requiredOnPlatform = onPlatform;
        ((string?)requiredOnPlatform.Attribute("Default")).Should().Be("{x:Static x:Double.PositiveInfinity}",
            "mobile platforms keep the existing fill layout");
        ((string?)requiredOnPlatform.Attribute(Xaml + "TypeArguments")).Should().Be("x:Double");

        requiredOnPlatform.Elements(Maui + "On").Should().NotContain(
            on => ((string?)on.Attribute("Platform")) == "Windows",
            "MAUI XAML uses the case-sensitive WinUI platform name; Windows is ignored at runtime");
        var winUi = requiredOnPlatform.Elements(Maui + "On")
            .SingleOrDefault(on => ((string?)on.Attribute("Platform")) == "WinUI");
        winUi.Should().NotBeNull();
        ((string?)winUi!.Attribute("Value")).Should().Be("{x:Static helpers:DesktopLayout.ContentColumnMaxWidth}");
    }

    [Fact]
    public void Windows_wide_layout_keeps_fill_alignment_so_rows_use_the_capped_width()
    {
        ContentColumn.Element(Maui + "CollectionView.HorizontalOptions").Should().BeNull(
            "MAUI centers a Fill child capped by MaximumWidthRequest; overriding Center makes rows collapse to their measured minimum");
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
