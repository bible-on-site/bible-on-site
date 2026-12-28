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

    public static DesktopSpreadPlan ForWidth(double viewportWidth) => ForWidth(viewportWidth, 1.0);

    public static DesktopSpreadPlan ForWidth(double viewportWidth, double textScale)
    {
        if (!double.IsFinite(viewportWidth) || viewportWidth <= 0)
        {
            return None;
        }

        var effectiveScale = double.IsFinite(textScale) && textScale > 1.0 ? textScale : 1.0;
        var minReader = Math.Min(DesktopLayout.ReaderColumnMaxWidth, DesktopLayout.ReaderViewportMinWidth * effectiveScale);
        var minCompanion = DesktopLayout.ReaderCompanionMinWidth * effectiveScale;
        var maxCompanion = Math.Max(minCompanion, DesktopLayout.ReaderCompanionMaxWidth * effectiveScale);
        var gap = DesktopLayout.ReaderSpreadGap;
        var companionWidth = Math.Clamp(
            viewportWidth * DesktopLayout.ReaderCompanionWidthRatio,
            minCompanion,
            maxCompanion);
        companionWidth = Math.Min(
            companionWidth,
            viewportWidth - gap - minReader);
        var readerWidth = viewportWidth - companionWidth - gap;
        if (companionWidth < minCompanion || readerWidth < minReader)
        {
            return None;
        }

        return new DesktopSpreadPlan(true, readerWidth, companionWidth, gap);
    }
}
