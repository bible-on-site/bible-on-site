namespace BibleOnSite.Helpers;

/// <summary>
/// Chooses the closest MAUI light/dark palette while Windows contrast themes
/// are active. Contrast themes are not light/dark themes, but the app's
/// authored palette has no contrast-theme resource axis; aligning the base
/// theme with the actual system window color prevents explicit ink/surface
/// pairs from inverting against WinUI's high-contrast text backplates.
/// </summary>
internal static class HighContrastThemePolicy
{
    public static AppTheme ForWindowColor(bool highContrast, byte red, byte green, byte blue)
    {
        if (!highContrast)
        {
            return AppTheme.Unspecified;
        }

        return WindowColorLuminance(red, green, blue) > 0.5 ? AppTheme.Light : AppTheme.Dark;
    }

    /// <summary>sRGB luminance of the managed Windows UI color channels.</summary>
    internal static double WindowColorLuminance(byte red, byte green, byte blue)
    {
        var redChannel = red / 255.0;
        var greenChannel = green / 255.0;
        var blueChannel = blue / 255.0;
        return (0.2126 * Linearize(redChannel)) + (0.7152 * Linearize(greenChannel)) + (0.0722 * Linearize(blueChannel));
    }

    private static double Linearize(double channel) => channel <= 0.04045
        ? channel / 12.92
        : Math.Pow((channel + 0.055) / 1.055, 2.4);
}
