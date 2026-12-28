using System.Xml.Linq;
using BibleOnSite.Helpers;

namespace BibleOnSite.Tests.Controls;

public class PerushimSheetChromeTests
{
    [Theory]
    [InlineData(360, true, true, true)]
    [InlineData(560, false, true, false)]
    [InlineData(0, true, false, false)]
    [InlineData(0, false, false, false)]
    [InlineData(-1, true, false, false)]
    public void UsesDockedChromeForACompanionWidthAndSystemColorsOnlyInHighContrast(
        double width, bool highContrast, bool docked, bool useSystemColors)
    {
        var isDocked = PerushimSheetChrome.IsDocked(width);

        Assert.Equal(docked, isDocked);
        Assert.Equal(useSystemColors, PerushimSheetChrome.UseSystemColors(isDocked, highContrast));
    }

    [Fact]
    public void DockedModeDetachesTheBottomSheetPanRecognizer()
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory is not null && !Directory.Exists(Path.Join(directory.FullName, "BibleOnSite", "Controls")))
        {
            directory = directory.Parent;
        }

        Assert.NotNull(directory);
        var code = File.ReadAllText(Path.Join(directory.FullName, "BibleOnSite", "Controls", "PerushimSheet.xaml.cs"));
        Assert.Contains("!IsOpen || IsDocked", code);
        Assert.Contains("PanRecognizerAttachment.SetActive(PerushimDragHandle, _panelPanRecognizer, !IsDocked)", code);
    }

    [Fact]
    public void SheetStartsWithBottomSheetChromeAndAnAccessibleDockedHeader()
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory is not null && !Directory.Exists(Path.Join(directory.FullName, "BibleOnSite", "Controls")))
        {
            directory = directory.Parent;
        }

        Assert.NotNull(directory);
        var sheet = XDocument.Load(Path.Join(directory.FullName, "BibleOnSite", "Controls", "PerushimSheet.xaml"));
        XNamespace xaml = "http://schemas.microsoft.com/winfx/2009/xaml";
        var heading = sheet.Descendants().Single(e => (string?)e.Attribute(xaml + "Name") == "PerushimHeading");
        var grip = sheet.Descendants().Single(e => (string?)e.Attribute("AutomationId") == "PerushimDragGrip");
        var close = sheet.Descendants().Single(e => (string?)e.Attribute("AutomationId") == "PerushimCloseButton");

        Assert.Equal("RoundRectangle 16,16,0,0", (string?)sheet.Root!.Attribute("StrokeShape"));
        Assert.Equal("Level2", (string?)heading.Attribute("SemanticProperties.HeadingLevel"));
        Assert.Equal("WordWrap", (string?)heading.Attribute("LineBreakMode"));
        Assert.Null(heading.Attribute("HeightRequest"));
        Assert.NotEqual("False", (string?)grip.Attribute("IsVisible"));
        Assert.Equal("False", (string?)close.Attribute("IsVisible"));
        Assert.Equal("סגירת פירושים", (string?)close.Attribute("SemanticProperties.Description"));
        Assert.Equal("סגירת פירושים", (string?)close.Attribute("ToolTipProperties.Text"));
        Assert.Equal("OnCloseClicked", (string?)close.Attribute("Clicked"));
        Assert.Equal("×", (string?)close.Attribute("Text"));
        Assert.Null(close.Attribute("FontFamily"));
    }
}
