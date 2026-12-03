using BibleOnSite.Helpers;

namespace BibleOnSite.Tests.Helpers;

public class SearchIntroductionGeometryTests
{
    [Theory]
    [InlineData(0)]
    [InlineData(-1)]
    [InlineData(double.NaN)]
    [InlineData(double.PositiveInfinity)]
    public void UnmeasurableTitle_HidesThePrompt(double titleWidth)
    {
        SearchIntroductionGeometry.Compute(titleWidth, progress: 0.5).Should().BeNull();
    }

    [Theory]
    [InlineData(96)]
    [InlineData(244)]
    public void Animation_FadesInThenContractsWithinTheTitle(double titleWidth)
    {
        var first = SearchIntroductionGeometry.Compute(titleWidth, progress: 0);
        var revealed = SearchIntroductionGeometry.Compute(titleWidth, progress: 0.18);
        var finished = SearchIntroductionGeometry.Compute(titleWidth, progress: 1);

        first!.Opacity.Should().Be(0);
        first.Scale.Should().BeLessThan(1);
        revealed!.Opacity.Should().Be(1);
        revealed.Scale.Should().Be(1);
        revealed.TextOpacity.Should().Be(1);
        finished!.Opacity.Should().Be(0);
        finished.TextOpacity.Should().Be(0);
        finished.TextScale.Should().Be(0.8);
    }
}
