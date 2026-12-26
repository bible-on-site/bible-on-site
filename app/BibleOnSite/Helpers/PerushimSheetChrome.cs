namespace BibleOnSite.Helpers;

internal static class PerushimSheetChrome
{
    public const double SheetTopCornerRadius = 16;

    public static bool IsDocked(double width) => width > 0;

    public static bool UseSystemColors(bool isDocked, bool highContrast) => isDocked && highContrast;
}
