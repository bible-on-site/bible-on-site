namespace BibleOnSite.Helpers;

internal readonly record struct DailyBulletinDesktopLayout(double ContentWidth, bool UseCardRow)
{
    public const double Gutter = 16;
    private const double RowBreakpoint = 840;
    private const double RowMaxWidth = 960;
    private const double StackMaxWidth = 420;

    public static DailyBulletinDesktopLayout Measure(double viewportWidth)
    {
        if (!double.IsFinite(viewportWidth) || viewportWidth <= 2 * Gutter)
        {
            return default;
        }

        var useRow = viewportWidth >= RowBreakpoint;
        return new(Math.Min(viewportWidth - 2 * Gutter, useRow ? RowMaxWidth : StackMaxWidth), useRow);
    }
}
