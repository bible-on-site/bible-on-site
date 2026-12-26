namespace BibleOnSite.Helpers;

public static class DesktopGridLayout
{
    public static double ThreeColumnBreakpoint { get; } = 720;

    public static int CardGridSpan(double width) => width >= ThreeColumnBreakpoint ? 3 : 2;
}
