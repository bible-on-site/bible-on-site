#if IOS || MACCATALYST
using Foundation;
using UIKit;
#endif

namespace BibleOnSite.Helpers;

/// <summary>Character spacing in device-independent units, applied by the text shaper.</summary>
public static class TextSpacing
{
    public static double Interface => 0.3;
    internal const double DefaultReading = 0.65;

    // Android uses em units, WinUI uses thousandths of an em.
    public static float ToEm(double spacing, double fontSize) =>
        fontSize > 0 ? (float)(spacing / fontSize) : 0;

    public static int ToWindows(double spacing, double fontSize) =>
        fontSize > 0 ? (int)Math.Round(1000 * spacing / fontSize) : 0;

#if IOS || MACCATALYST
    internal static void ApplyKerning(NSMutableAttributedString text, double spacing)
    {
        // Use the same point-based kern as MAUI. NSTracking makes TextKit
        // draw the final line of a justified RTL paragraph over the line
        // above it. Keep a single attribute across all runs so shaping and
        // UTF-16 ranges for marks, links and recitation highlights stay intact.
        if (text.Length == 0)
        {
            return;
        }
        var range = new NSRange(0, text.Length);
        if (spacing > 0)
        {
            using var amount = NSNumber.FromDouble(spacing);
            text.AddAttribute(UIStringAttributeKey.KerningAdjustment, amount, range);
        }
        else
        {
            text.RemoveAttribute(UIStringAttributeKey.KerningAdjustment, range);
        }
    }
#endif
}
