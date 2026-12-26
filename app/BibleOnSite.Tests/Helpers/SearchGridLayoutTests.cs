using System.Xml.Linq;
using BibleOnSite.Helpers;

namespace BibleOnSite.Tests.Helpers;

public class SearchGridLayoutTests
{
    private static readonly string AppRoot = Path.GetFullPath(
        Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", "BibleOnSite"));
    private static readonly XNamespace Maui = "http://schemas.microsoft.com/dotnet/2021/maui";

    [Theory]
    [InlineData(-1, 1)]
    [InlineData(double.NaN, 1)]
    [InlineData(0, 1)]
    [InlineData(679.99, 1)]
    [InlineData(680, 2)]
    [InlineData(920, 2)]
    public void SearchGridSpan_FollowsAvailablePanelWidth(double width, int columns) =>
        SearchGridLayout.SearchGridSpan(width).Should().Be(columns);

    [Theory]
    [InlineData(680, 2, 0, 340)]
    [InlineData(919.5, 2, 8, 451)]
    [InlineData(600, 1, 0, 600)]
    public void CellWidth_DerivesFromThePanelRatherThanItemContent(
        double panelWidth, int span, double columnSpacing, double expectedWidth) =>
        SearchGridLayout.CellWidth(panelWidth, span, columnSpacing).Should().Be(expectedWidth);

    [Theory]
    [InlineData(0)]
    [InlineData(-1)]
    [InlineData(double.NaN)]
    public void CellWidth_LeavesTheNativeDefaultBeforeThePanelIsMeasured(double panelWidth) =>
        SearchGridLayout.CellWidth(panelWidth, 1, 0).Should().BeNaN();

    [Theory]
    [InlineData("Controls/FloatingSearchBar.xaml", "SearchPanel", "Grid", "ReaderColumnMaxWidth")]
    [InlineData("Controls/TanahpediaSearchPanel.xaml", "TanahpediaSearchPanelContent", "Grid", "ReaderColumnMaxWidth")]
    [InlineData("Controls/TanahpediaSearchPanel.xaml", "TanahpediaSearchSheet", "Border", "ReaderColumnMaxWidth")]
    [InlineData("Pages/ContactPage.xaml", null, "VerticalStackLayout", "ContentColumnMaxWidth")]
    [InlineData("Pages/DonationsPage.xaml", null, "VerticalStackLayout", "ContentColumnMaxWidth")]
    [InlineData("Pages/TosPage.xaml", null, "VerticalStackLayout", "ContentColumnMaxWidth")]
    public void ContentColumn_IsCappedOnlyOnWindows(string file, string? automationId, string layout, string constant)
    {
        var document = XDocument.Load(Path.Combine(AppRoot, file));
        var column = automationId is null
            ? document.Descendants(Maui + "ScrollView").First().Element(Maui + layout)!
            : document.Descendants(Maui + layout).Single(element => (string?)element.Attribute("AutomationId") == automationId);
        var platform = column.Element(Maui + $"{layout}.MaximumWidthRequest")!
            .Element(Maui + "OnPlatform")!;
        ((string?)platform.Attribute("Default")).Should().Be("{x:Static x:Double.PositiveInfinity}");
        var winUi = platform.Elements(Maui + "On").Should().ContainSingle().Subject;
        ((string?)winUi.Attribute("Platform")).Should().Be("WinUI");
        ((string?)winUi.Attribute("Value")).Should().Be($"{{x:Static helpers:DesktopLayout.{constant}}}");
    }

    [Fact]
    public void TanahpediaFilterSheetOverlay_CoversTheSearchHeaderAndContent()
    {
        XNamespace xaml = "http://schemas.microsoft.com/winfx/2009/xaml";
        var document = XDocument.Load(Path.Combine(AppRoot, "Controls", "TanahpediaSearchPanel.xaml"));
        var layout = document.Descendants(Maui + "Grid").Single(grid => (string?)grid.Attribute(xaml + "Name") == "SearchLayout");
        var overlay = layout.Elements(Maui + "Grid").Single(grid => (string?)grid.Attribute(xaml + "Name") == "FilterSheetOverlay");
        ((string?)overlay.Attribute("Grid.RowSpan")).Should().Be("2");
        ((string?)overlay.Attribute("ZIndex")).Should().Be("20");
    }

    [Fact]
    public void TanahpediaFilterSheet_HasTheSameDismissActionAsTheCorpusSheet()
    {
        var button = DismissButton("TanahpediaSearchPanel", "TanahpediaSearchSheetDismissButton");
        var corpusButton = DismissButton("FloatingSearchBar", "SearchSheetDismissButton");
        ((string?)button.Attribute("SemanticProperties.Description")).Should().Be("סגירת ההגדרות");
        ((string?)button.Attribute("Text")).Should().Be((string?)corpusButton.Attribute("Text"));
        ((string?)button.Attribute("Clicked")).Should().Be("OnSheetDismissed");
        button.Ancestors(Maui + "Border").Should().Contain(
            border => (string?)border.Attribute("AutomationId") == "TanahpediaSearchSheet");
    }

    private static XElement DismissButton(string control, string automationId) =>
        XDocument.Load(Path.Combine(AppRoot, "Controls", $"{control}.xaml"))
            .Descendants(Maui + "Button").Single(button => (string?)button.Attribute("AutomationId") == automationId);
}
