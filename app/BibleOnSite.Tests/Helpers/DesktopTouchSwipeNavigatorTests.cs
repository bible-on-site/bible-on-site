using BibleOnSite.Helpers;

namespace BibleOnSite.Tests.Helpers;

public class DesktopTouchSwipeNavigatorTests
{
    [Theory]
    [InlineData(false, 48, 0, 1)]
    [InlineData(true, -80, 12, -1)]
    [InlineData(false, -48, 0, -1)]
    [InlineData(true, 80, -12, 1)]
    public void CompletedHorizontalManipulationStepsInThePhysicalRtlDirection(bool pen, int dx, int dy, int direction)
    {
        var device = pen ? DesktopSwipeDevice.Pen : DesktopSwipeDevice.Touch;
        Assert.Equal(direction, DesktopTouchSwipeNavigator.Direction(device, dx, dy));
    }

    [Theory]
    [InlineData(0, 0)]
    [InlineData(47, 0)]
    [InlineData(0, 80)]
    [InlineData(60, 40)]
    public void TapsShortDragsAndNonHorizontalDragsDoNotNavigate(int dx, int dy)
    {
        Assert.Null(DesktopTouchSwipeNavigator.Direction(DesktopSwipeDevice.Touch, dx, dy));
        Assert.Null(DesktopTouchSwipeNavigator.Direction(DesktopSwipeDevice.Pen, dx, dy));
    }

    [Fact]
    public void MouseManipulationDoesNotNavigate()
    {
        Assert.Null(DesktopTouchSwipeNavigator.Direction(DesktopSwipeDevice.Other, 80, 0));
    }
}
