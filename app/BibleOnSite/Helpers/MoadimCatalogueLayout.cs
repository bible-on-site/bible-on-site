namespace BibleOnSite.Helpers;

public static class MoadimCatalogueLayout
{
    public static double MaxWidth { get; } = 1160;

    public static int ColumnCount(double availableWidth) => availableWidth switch
    {
        >= 1080 => 3,
        >= 720 => 2,
        _ => 1,
    };
}
