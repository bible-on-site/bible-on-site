namespace BibleOnSite.Helpers;

internal static class HomeDesktopLayout
{
    public const double WideBreakpoint = 900;
    public const double NarrowMaxWidth = 680;
    public const double WideMaxWidth = 1120;

    public static Plan ForWidth(bool isWindows, double width, bool showMasora) =>
        new(isWindows && width >= WideBreakpoint, showMasora);

    internal readonly record struct Plan(bool IsWide, bool ShowMasora)
    {
        public double MaximumWidth => IsWide ? WideMaxWidth : NarrowMaxWidth;
        public int FeatureColumns => IsWide ? 2 : 1;
        public int PrimaryColumns => IsWide ? (ShowMasora ? 4 : 3) : 2;
        public int SecondaryColumns => IsWide ? 3 : 2;

        public TilePosition Feature(int index) => Place(index, FeatureColumns);
        public TilePosition Primary(int index) =>
            !IsWide && !ShowMasora && index == 2
                ? new(1, 0, 2)
                : Place(index, PrimaryColumns);
        public TilePosition Secondary(int index) => Place(index, SecondaryColumns);

        private static TilePosition Place(int index, int columns) => new(index / columns, index % columns);
    }

    internal readonly record struct TilePosition(int Row, int Column, int ColumnSpan = 1);
}
