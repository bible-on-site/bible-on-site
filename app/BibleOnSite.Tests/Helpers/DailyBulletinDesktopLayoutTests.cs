using BibleOnSite.Helpers;

namespace BibleOnSite.Tests.Helpers;

public class DailyBulletinDesktopLayoutTests
{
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
