using Microsoft.Maui;

namespace BibleOnSite.Helpers;

/// <summary>
/// Per-frame geometry for the reader's decorative search-introduction pill.
/// The inputs are read live on every animation frame because returning from
/// Preferences can resize the Back capsule after the animation has already
/// started (#3938).
/// </summary>
public static class SearchIntroductionGeometry
{
    public sealed record Frame(
        double WidthRequest,
        double Opacity,
        double Scale,
        double TextOpacity,
        double TextScale);

    /// <summary>
    /// Computes one introduction frame inside the live center slot. A null
    /// result means the slot is not currently measurable and the pill must
    /// stay transparent rather than paint over neighboring navigation chrome.
    /// </summary>
    public static Frame? Compute(
        double navigationBarWidth,
        double edgeChromeWidth,
        double titleHorizontalMargin,
        double toolbarWidth,
        double progress)
    {
        if (navigationBarWidth <= 0 || toolbarWidth <= 0)
        {
            return null;
        }

        var clampedProgress = Math.Clamp(progress, 0, 1);
        var reveal = Math.Min(clampedProgress / 0.18, 1);
        var contraction = Easing.CubicInOut.Ease(Math.Clamp((clampedProgress - 0.6) / 0.4, 0, 1));
        var sourceWidth = navigationBarWidth - edgeChromeWidth - titleHorizontalMargin;
        var introductionWidth = Math.Min(toolbarWidth - 8, sourceWidth);
        if (sourceWidth <= 0 || introductionWidth <= 0)
        {
            return null;
        }

        return new Frame(
            WidthRequest: introductionWidth + (sourceWidth - introductionWidth) * contraction,
            Opacity: reveal * (1 - contraction),
            Scale: 0.96 + 0.04 * reveal,
            TextOpacity: 1 - contraction,
            TextScale: 1 - 0.2 * contraction);
    }
}
