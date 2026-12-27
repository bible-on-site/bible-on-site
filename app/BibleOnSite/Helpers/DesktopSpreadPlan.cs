namespace BibleOnSite.Helpers;

/// <summary>
/// Pure width rule for the Windows reader/articles companion spread (#4266):
/// wide windows keep scripture beside articles, while narrow windows keep the
/// existing single-pane swap. Widths are device-independent units.
/// </summary>
public readonly record struct DesktopSpreadPlan(
    bool IsActive,
    double ReaderWidth,
    double CompanionWidth,
    double Gap)
{
    public static DesktopSpreadPlan None => new(false, 0, 0, 0);

    public static DesktopSpreadPlan ForWidth(double viewportWidth)
    {
        if (!double.IsFinite(viewportWidth) || viewportWidth <= 0)
        {
            return None;
        }

        var gap = DesktopLayout.ReaderSpreadGap;
        var companionWidth = Math.Clamp(
            viewportWidth * DesktopLayout.ReaderCompanionWidthRatio,
            DesktopLayout.ReaderCompanionMinWidth,
            DesktopLayout.ReaderCompanionMaxWidth);
        companionWidth = Math.Min(
            companionWidth,
            viewportWidth - gap - DesktopLayout.ReaderViewportMinWidth);
        var readerWidth = viewportWidth - companionWidth - gap;
        if (companionWidth < DesktopLayout.ReaderCompanionMinWidth
            || readerWidth < DesktopLayout.ReaderViewportMinWidth)
        {
            return None;
        }

        return new DesktopSpreadPlan(true, readerWidth, companionWidth, gap);
    }
}
