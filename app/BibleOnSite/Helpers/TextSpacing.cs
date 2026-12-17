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
}
