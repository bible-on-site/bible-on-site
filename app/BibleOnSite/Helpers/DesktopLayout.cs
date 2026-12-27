namespace BibleOnSite.Helpers;

/// <summary>
/// Width constants for the Windows desktop layout. The app targets
/// touch-first mobile layouts; on a desktop monitor those layouts stretch
/// to the full window width, producing unreadable text lines and scattered
/// reader actions. These values cap the content column while leaving the
/// surrounding chrome (top bar, side gutters) untouched (#2766).
/// </summary>
public static class DesktopLayout
{
    /// <summary>
    /// Maximum width of the scripture/article content column on Windows.
    /// ~920 dips keeps Hebrew reading lines short enough to track with the
    /// eye on a maximized 24"+ monitor, while wide tables (perushim) still
    /// have room. Also used for search results and reader overlays.
    /// </summary>
    public static double ReaderColumnMaxWidth { get; } = 920;

    /// <summary>
    /// Maximum width of the floating reader bottom-bar on Windows. The bar
    /// positions its actions proportionally; capping it keeps the actions
    /// clustered under the column instead of scattered across the window.
    /// </summary>
    public static double ReaderBarMaxWidth { get; } = 560;

    /// <summary>
    /// Maximum width of the perushim bottom sheet on Windows below the reader-spread breakpoint.
    /// </summary>
    public static double ReaderSheetMaxWidth { get; } = 760;

    /// <summary>
    /// Maximum width of generic content columns on Windows (preferences,
    /// about-style pages, article/tanahpedia entry bodies).
    /// </summary>
    public static double ContentColumnMaxWidth { get; } = 960;

    /// <summary>Width of the Shell navigation pane in dips.</summary>
    public static double NavPaneWidth { get; } = 300;

    /// <summary>
    /// Minimum reader viewport that must remain beside a docked navigation
    /// pane. Below this the drawer stays an overlay instead of squeezing the
    /// perek (#3923).
    /// </summary>
    public static double ReaderViewportMinWidth { get; } = 700;

    /// <summary>
    /// Compatibility breakpoint for the stock 300-dip pane. The live decision
    /// uses the measured pane width rather than assuming this exact total.
    /// </summary>
    public static double NavPaneBreakpoint => NavPaneWidth + ReaderViewportMinWidth;

    /// <summary>Minimum width of a reader companion pane in a desktop spread.</summary>
    public static double ReaderCompanionMinWidth { get; } = 360;

    /// <summary>Maximum width of a reader companion pane in a desktop spread.</summary>
    public static double ReaderCompanionMaxWidth { get; } = 560;

    /// <summary>Preferred companion width as a fraction of the reader viewport.</summary>
    public static double ReaderCompanionWidthRatio { get; } = 0.38;

    /// <summary>Visual separation between the scripture and companion panes.</summary>
    public static double ReaderSpreadGap { get; } = 16;

    /// <summary>Minimum viewport width at which the two-pane spread can remain comfortable.</summary>
    public static double ReaderSpreadMinWidth => ReaderViewportMinWidth + ReaderCompanionMinWidth + ReaderSpreadGap;
}
