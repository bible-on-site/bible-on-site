using Microsoft.Maui;

namespace BibleOnSite.Helpers;

/// <summary>
/// Animation for the reader's search hint within its measured chapter-title slot.
/// </summary>
public static class SearchIntroductionGeometry
{
    public sealed record Frame(
        double Opacity,
        double Scale,
        double TextOpacity,
        double TextScale);

    /// <summary>
    /// Computes one introduction frame inside the live center slot. A null
    /// result means the slot is not currently measurable and the pill must
    /// stay transparent rather than paint over neighboring navigation chrome.
    /// </summary>
    public static Frame? Compute(double titleWidth, double progress)
    {
        if (!double.IsFinite(titleWidth) || titleWidth <= 0)
        {
            return null;
        }

        var clampedProgress = Math.Clamp(progress, 0, 1);
        var reveal = Math.Min(clampedProgress / 0.18, 1);
        var contraction = Easing.CubicInOut.Ease(Math.Clamp((clampedProgress - 0.6) / 0.4, 0, 1));
        return new Frame(
            Opacity: reveal * (1 - contraction),
            Scale: 0.96 + 0.04 * reveal,
            TextOpacity: 1 - contraction,
            TextScale: 1 - 0.2 * contraction);
    }
}
