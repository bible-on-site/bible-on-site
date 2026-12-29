namespace BibleOnSite.Helpers;

internal enum DesktopSwipeDevice { Other, Touch, Pen }

internal static class DesktopTouchSwipeNavigator
{
    private const double SwipeDistance = 48;
    private const double AxisRatio = 1.5;

    public static int? Direction(DesktopSwipeDevice device, double dx, double dy) =>
        device is DesktopSwipeDevice.Touch or DesktopSwipeDevice.Pen &&
        Math.Abs(dx) >= SwipeDistance && Math.Abs(dx) > Math.Abs(dy) * AxisRatio
            ? -Math.Sign(dx) // Flat sliding pager: Hebrew next is toward the physical left (#4262 D-4).
            : null;
}
