using BibleOnSite.Helpers;

namespace BibleOnSite.Tests.Helpers;

public class DesktopGridLayoutTests
{
    [Theory]
    [InlineData(719, 2)]
    [InlineData(720, 3)]
    [InlineData(721, 3)]
    public void CardGridSpan_UsesThreeColumnsAtTheBreakpoint(double width, int expected) =>
        Assert.Equal(expected, DesktopGridLayout.CardGridSpan(width));
}
