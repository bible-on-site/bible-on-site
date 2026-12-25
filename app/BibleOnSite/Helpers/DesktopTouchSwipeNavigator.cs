namespace BibleOnSite.Helpers;

internal enum DesktopSwipeDevice { Other, Touch, Pen }

internal sealed class DesktopTouchSwipeNavigator
{
    private const double ScrollSlop = 12;
    private const double SwipeDistance = 48;
    private const double AxisRatio = 1.5;

    private (uint Id, double X, double Y)? _start;

    public void Press(uint id, DesktopSwipeDevice device, double x, double y)
    {
        if (device is DesktopSwipeDevice.Touch or DesktopSwipeDevice.Pen)
        {
            _start = _start is not { } start || start.Id == id ? (id, x, y) : null;
        }
    }

    public void Move(uint id, double x, double y)
    {
        if (_start is { } start && start.Id == id)
        {
            var dy = Math.Abs(y - start.Y);
            if (dy > ScrollSlop && dy > Math.Abs(x - start.X) * AxisRatio)
            {
                Cancel(id);
            }
        }
    }

    public int? Release(uint id, double x, double y)
    {
        if (_start is not { } start || start.Id != id)
        {
            return null;
        }

        Reset();
        var dx = x - start.X;
        var distance = Math.Abs(dx);
        return distance >= SwipeDistance && distance > Math.Abs(y - start.Y) * AxisRatio
            ? Math.Sign(dx) // Same physical RTL direction as SwipeNavigationTracker.
            : null;
    }

    public void Cancel(uint id)
    {
        if (_start?.Id == id) { Reset(); }
    }

    public void Reset() => _start = null;
}
