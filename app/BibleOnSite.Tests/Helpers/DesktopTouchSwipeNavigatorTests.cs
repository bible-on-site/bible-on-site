using BibleOnSite.Helpers;

namespace BibleOnSite.Tests.Helpers;

public class DesktopTouchSwipeNavigatorTests
{
    [Theory]
    [InlineData(false, 48, 0, 1)]
    [InlineData(true, -80, 12, -1)]
    public void HorizontalContactStepsOnceInThePhysicalRtlDirection(bool pen, int dx, int dy, int direction)
    {
        var swipe = new DesktopTouchSwipeNavigator();
        swipe.Press(1, pen ? DesktopSwipeDevice.Pen : DesktopSwipeDevice.Touch, 100, 100);
        swipe.Move(1, 100 + dx / 2.0, 100 + dy / 2.0);

        Assert.Equal(direction, swipe.Release(1, 100 + dx, 100 + dy));
        Assert.Null(swipe.Release(1, 100 + dx, 100 + dy));
    }

    [Theory]
    [InlineData(0, 0)]
    [InlineData(47, 0)]
    [InlineData(0, 80)]
    [InlineData(60, 40)]
    public void TapsShortDragsAndNonHorizontalDragsDoNotNavigate(int dx, int dy)
    {
        var swipe = new DesktopTouchSwipeNavigator();
        swipe.Press(1, DesktopSwipeDevice.Touch, 0, 0);

        Assert.Null(swipe.Release(1, dx, dy));
    }

    [Fact]
    public void VerticalScrollCannotTurnIntoUnitNavigation()
    {
        var swipe = new DesktopTouchSwipeNavigator();
        swipe.Press(1, DesktopSwipeDevice.Touch, 0, 0);
        swipe.Move(1, 1, 24);

        Assert.Null(swipe.Release(1, 80, 0));
    }

    [Fact]
    public void MouseDragAndUnmatchedPointerEventsDoNotNavigateOrInterruptTouch()
    {
        var swipe = new DesktopTouchSwipeNavigator();
        swipe.Press(2, DesktopSwipeDevice.Other, 0, 0);
        Assert.Null(swipe.Release(2, 80, 0));

        swipe.Press(1, DesktopSwipeDevice.Pen, 0, 0);
        swipe.Press(2, DesktopSwipeDevice.Other, 0, 0);
        swipe.Move(2, 0, 80);
        swipe.Cancel(2);
        Assert.Null(swipe.Release(2, 80, 0));
        Assert.Equal(1, swipe.Release(1, 80, 0));
    }

    [Fact]
    public void MultipleContactsCaptureLossAndResetClearTheGesture()
    {
        var swipe = new DesktopTouchSwipeNavigator();
        swipe.Press(1, DesktopSwipeDevice.Touch, 0, 0);
        swipe.Press(2, DesktopSwipeDevice.Touch, 0, 0);
        Assert.Null(swipe.Release(1, 80, 0));
        Assert.Null(swipe.Release(2, 80, 0));

        swipe.Press(1, DesktopSwipeDevice.Touch, 0, 0);
        swipe.Cancel(1);
        Assert.Null(swipe.Release(1, 80, 0));

        swipe.Press(1, DesktopSwipeDevice.Touch, 0, 0);
        swipe.Reset();
        Assert.Null(swipe.Release(1, 80, 0));
    }

    [Fact]
    public void ReusedPointerIdBeginsAtTheNewPress()
    {
        var swipe = new DesktopTouchSwipeNavigator();
        swipe.Press(1, DesktopSwipeDevice.Touch, 0, 0);
        swipe.Press(1, DesktopSwipeDevice.Touch, 100, 0);

        Assert.Null(swipe.Release(1, 100, 0));
    }
}
