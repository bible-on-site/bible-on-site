using BibleOnSite.Helpers;

namespace BibleOnSite.Tests.Helpers;

public class MoadimCatalogueLayoutTests
{
    [Theory]
    [InlineData(double.NaN, 1)]
    [InlineData(-1, 1)]
    [InlineData(0, 1)]
    [InlineData(719.9, 1)]
    [InlineData(720, 2)]
    [InlineData(1079.9, 2)]
    [InlineData(1080, 3)]
    [InlineData(2560, 3)]
    public void ColumnCount_UsesAvailableWidth(double width, int expected) =>
        MoadimCatalogueLayout.ColumnCount(width).Should().Be(expected);

    [Fact]
    public void MaxWidth_CapsTheThreeColumnCatalogue()
    {
        MoadimCatalogueLayout.MaxWidth.Should().Be(1160);
        MoadimCatalogueLayout.ColumnCount(MoadimCatalogueLayout.MaxWidth).Should().Be(3);
    }
}
