using BibleOnSite.Helpers;
using static BibleOnSite.Helpers.HomeDesktopLayout;

namespace BibleOnSite.Tests.Helpers;

public class HomeDesktopLayoutTests
{
    [Theory]
    [InlineData(true, 0, false, NarrowMaxWidth)]
    [InlineData(true, 899.9, false, NarrowMaxWidth)]
    [InlineData(true, WideBreakpoint, true, WideMaxWidth)]
    [InlineData(true, 1400, true, WideMaxWidth)]
    [InlineData(false, 1400, false, NarrowMaxWidth)]
    public void ForWidth_UsesWideLayoutOnlyOnWindowsAtTheBreakpoint(
        bool isWindows, double width, bool wide, double maximumWidth)
    {
        var plan = HomeDesktopLayout.ForWidth(isWindows, width, showMasora: false);

        plan.IsWide.Should().Be(wide);
        plan.MaximumWidth.Should().Be(maximumWidth);
    }

    [Theory]
    [InlineData(false, 3)]
    [InlineData(true, 4)]
    public void WideLayout_ReflowsAllThreeGroups(bool showMasora, int primaryColumns)
    {
        var plan = HomeDesktopLayout.ForWidth(true, WideBreakpoint, showMasora);

        plan.FeatureColumns.Should().Be(2);
        plan.PrimaryColumns.Should().Be(primaryColumns);
        plan.SecondaryColumns.Should().Be(3);
        Enumerable.Range(0, 2).Select(plan.Feature)
            .Should().Equal(new TilePosition(0, 0), new TilePosition(0, 1));
        Enumerable.Range(0, primaryColumns).Select(plan.Primary)
            .Should().Equal(Enumerable.Range(0, primaryColumns).Select(column => new TilePosition(0, column)));
        Enumerable.Range(0, 5).Select(plan.Secondary).Should().Equal(
            new TilePosition(0, 0), new TilePosition(0, 1), new TilePosition(0, 2),
            new TilePosition(1, 0), new TilePosition(1, 1));
    }

    [Theory]
    [InlineData(false, 2)]
    [InlineData(true, 1)]
    public void NarrowLayout_KeepsTheExistingRows(bool showMasora, int tanahpediaSpan)
    {
        var plan = HomeDesktopLayout.ForWidth(true, WideBreakpoint - 1, showMasora);

        plan.FeatureColumns.Should().Be(1);
        plan.PrimaryColumns.Should().Be(2);
        plan.SecondaryColumns.Should().Be(2);
        Enumerable.Range(0, 2).Select(plan.Feature)
            .Should().Equal(new TilePosition(0, 0), new TilePosition(1, 0));
        plan.Primary(0).Should().Be(new TilePosition(0, 0));
        plan.Primary(1).Should().Be(new TilePosition(0, 1));
        plan.Primary(2).Should().Be(new TilePosition(1, 0, tanahpediaSpan));
        plan.Primary(3).Should().Be(new TilePosition(1, 1));
        Enumerable.Range(0, 5).Select(plan.Secondary).Should().Equal(
            new TilePosition(0, 0), new TilePosition(0, 1), new TilePosition(1, 0),
            new TilePosition(1, 1), new TilePosition(2, 0));
    }
}
