namespace BibleOnSite.Helpers;

/// <summary>Vertical geometry of one drawable pasuk word in the תיקון flow content.</summary>
internal sealed record TikkunReadingWord(int PasukNum, double Top, double Bottom);

/// <summary>The laid-out pasuk words and the bottom edge of drawable reading content.</summary>
internal sealed record TikkunReadingLayout(IReadOnlyList<TikkunReadingWord> Words, double TextEnd);

/// <summary>
/// Pure reading-position rules for the continuous תיקון flow. The axis stays
/// pasuk-quantized like the regular reader, but the anchor is chosen in reading
/// order rather than by vertical geometry alone: two pesukim can share one
/// justified line, and שניים מקרא intentionally emits repeated copies.
/// </summary>
internal static class TikkunReadingProgress
{
    /// <summary>
    /// First pasuk whose drawable word intersects the viewport. Words are
    /// supplied in reading order with nondecreasing line bottoms, so a
    /// preceding pasuk that shares the line remains the anchor until its last
    /// reading-order word leaves the unobstructed viewport. Break tokens and
    /// pasuk markers carry no pasuk metadata and are absent from this sequence.
    /// </summary>
    public static int? AnchorPasuk(
        IReadOnlyList<TikkunReadingWord> words,
        double viewportTop,
        double viewportHeight,
        double topChromeOcclusion = 0)
    {
        if (viewportHeight <= 0)
        {
            return null;
        }
        var readableTop = viewportTop + Math.Max(0, topChromeOcclusion);
        var viewportBottom = viewportTop + viewportHeight;
        var low = 0;
        var high = words.Count;
        while (low < high)
        {
            var middle = low + (high - low) / 2;
            if (words[middle].Bottom <= readableTop)
            {
                low = middle + 1;
            }
            else
            {
                high = middle;
            }
        }
        return low < words.Count && words[low].Top < viewportBottom
            ? words[low].PasukNum
            : null;
    }

    /// <summary>
    /// Completion mirrors the regular reader: the unobstructed viewport must
    /// reach the end of reading content. Floating bottom chrome occludes its
    /// overlap but does not make shorter content impossible to complete.
    /// </summary>
    public static bool ContentEndVisible(
        double textEnd,
        double viewportTop,
        double viewportHeight,
        double bottomChromeOcclusion)
    {
        if (textEnd <= 0 || viewportHeight <= 0)
        {
            return false;
        }
        var readableBottom = viewportTop +
            Math.Max(0, viewportHeight - Math.Max(0, bottomChromeOcclusion));
        return textEnd <= readableBottom + 0.5;
    }
}
