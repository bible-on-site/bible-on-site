using System.Xml.Linq;
using BibleOnSite.Helpers;

namespace BibleOnSite.Tests.Helpers;

public class DailyBulletinDesktopLayoutTests
{
    [Fact]
    public void JoinButton_UsesPageCommandOnBothCardPathsAndPassesTheCard()
    {
        var pagePath = Path.Join(AppContext.BaseDirectory, "..", "..", "..", "..",
            "BibleOnSite", "Pages", "DailyBulletinPage.xaml");
        var page = XDocument.Load(pagePath);
        XNamespace maui = "http://schemas.microsoft.com/dotnet/2021/maui";
        XNamespace xaml = "http://schemas.microsoft.com/winfx/2009/xaml";
        var cards = Assert.Single(page.Descendants(maui + "FlexLayout"),
            element => (string?)element.Attribute(xaml + "Name") == "JoinCards");
        var button = Assert.Single(cards.Descendants(maui + "Button"),
            element => (string?)element.Attribute(xaml + "Name") == "JoinButton");

        Assert.Equal("{Binding BindingContext.JoinCommand, Source={x:Reference JoinCards}}",
            (string?)button.Attribute("Command"));
        Assert.Equal("{Binding .}", (string?)button.Attribute("CommandParameter"));

        var code = File.ReadAllText(pagePath + ".cs");
        Assert.Contains("card.FindByName<Button>(\"JoinButton\")", code, StringComparison.Ordinal);
        Assert.Contains("joinButton.Command = _viewModel.JoinCommand;", code, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData(1600, 960)]
    [InlineData(840, 808)]
    public void Measure_WideViewportUsesCappedRow(double viewportWidth, double contentWidth)
    {
        DailyBulletinDesktopLayout.Measure(viewportWidth)
            .Should().Be(new DailyBulletinDesktopLayout(contentWidth, true));
    }

    [Theory]
    [InlineData(839, 420)]
    [InlineData(620, 420)]
    [InlineData(400, 368)]
    public void Measure_NarrowViewportUsesStackWithGutters(double viewportWidth, double contentWidth)
    {
        DailyBulletinDesktopLayout.Measure(viewportWidth)
            .Should().Be(new DailyBulletinDesktopLayout(contentWidth, false));
    }

    [Theory]
    [InlineData(32)]
    [InlineData(0)]
    [InlineData(-1)]
    [InlineData(double.NaN)]
    [InlineData(double.PositiveInfinity)]
    public void Measure_UnavailableViewportDoesNotSizeContent(double viewportWidth)
    {
        DailyBulletinDesktopLayout.Measure(viewportWidth).Should().Be(default(DailyBulletinDesktopLayout));
    }
}
